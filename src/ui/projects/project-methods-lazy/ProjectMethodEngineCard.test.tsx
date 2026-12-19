// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRecipient, type ProjectMethodAuthoringRequest } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { ENGINE_CONNECTION_COPY as ENGINE } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { ENGINE_DOOR_COPY as DOOR } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GeneralImageWorkerHttpError } from '@/lib/automation/generalImage/errors';
import { sampleTestProof, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { ProjectMethodEngineCard, useProjectMethodAuthoringConnection, type ProjectMethodEngineCardProps } from './ProjectMethodEngineCard';
import { ProjectMethodRecoveredReceipt, readLastProjectMethodRun, rememberProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import type { ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { projectMethodEngineRecipientCopy } from './projectMethodEngineRecipientCopy';
import { PROJECT_METHOD_NO_ENGINE_COPY as NO_ENGINE, projectMethodCountLine } from './projectMethodNoEngineCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PRIMARY } from './projectMethodsStyles';

const mocks = vi.hoisted(() => ({ author: vi.fn(), ready: vi.fn(), prepare: vi.fn(), receipt: vi.fn(), discover: vi.fn(), connect: vi.fn(), readSaved: vi.fn(), trySamples: vi.fn() }));
/** The shared Slider is a Radix thumb: step it with arrow keys from its current value to the target. */
function keySliderTo(thumb: HTMLElement, target: number, step = 0.5) {
  const steps = Math.round((target - Number(thumb.getAttribute('aria-valuenow'))) / step);
  for (let index = 0; index < Math.abs(steps); index += 1) fireEvent.keyDown(thumb, { key: steps > 0 ? 'ArrowRight' : 'ArrowLeft' });
}
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection,
  subscribe: (listener: () => void) => { connectionListeners.add(listener); return () => connectionListeners.delete(listener); },
  discover: mocks.discover, connect: mocks.connect,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageSessionSetup', () => ({ generalImageSessionSetup: { get: () => ({ pairingAddress: 'loopback-address', maxModelCostMicros: sessionCap }), getOffer: () => null,
  subscribe: (listener: () => void) => { setupListeners.add(listener); return () => setupListeners.delete(listener); }, } }));
// The card reads one status; these tests steer its two parts separately.
vi.mock('@/lib/automation/generalImage/client', () => ({ createProjectMethodAuthoringClient: () => ({ author: mocks.author, ready: mocks.ready, receipt: mocks.receipt,
  status: async (signal: AbortSignal) => await mocks.ready(signal) ? { ready: true, recipient: engineRecipient } : null }) }));
vi.mock('./projectMethodAuthoringPreviews', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodAuthoringPreviews')>(), prepareProjectMethodPreviews: mocks.prepare,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved,
  tryProjectMethodOnSamples: mocks.trySamples,
}));
vi.mock('./RgbaView', async importOriginal => ({ ...await importOriginal<typeof import('./RgbaView')>(), RgbaView: () => null }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({}) }));

const ids = ['a', 'b', 'c'];
const project = { id: 'catalogue', documents: [...ids, 'not-selected'].map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
const previews: ProjectMethodPreview[] = ids.map((refId, index) => ({ refId, title: `Photo ${refId}`, byteDigest: refId,
  copy: { id: `sample-${index + 1}`, role: 'sample', width: 2, height: 2, dataUrl: `data:image/jpeg;base64,AAA${index}` } }));
let connection = { phase: 'connected', worker: candidateFixtureStatus };
const connectionListeners = new Set<() => void>();
const request = 'Centre each product';
const defaultCap = PROJECT_METHOD_AUTHORING.capMicros;
let sessionCap: number | undefined;
let engineRecipient: ProjectMethodAuthoringRecipient = 'openai';
const setupListeners = new Set<() => void>();

function Receipt({ run }: { readonly run: LastProjectMethodRun }) {
  const [current, setCurrent] = useState(run);
  return <ProjectMethodRecoveredReceipt onRecovered={setCurrent} onDismiss={vi.fn()} projectId={project.id} run={current} showSettled />;
}

function EngineCard(props: Omit<ProjectMethodEngineCardProps, 'engine' | 'lastRun' | 'onRunChange' | 'onUseOnDevice'>) {
  const engine = useProjectMethodAuthoringConnection();
  const [run, setRun] = useState<LastProjectMethodRun | null>(null);
  return <>
    {run ? <Receipt key={run.runId} run={run} /> : null}
    <ProjectMethodEngineCard {...props} engine={engine} lastRun={run} onRunChange={setRun} onUseOnDevice={vi.fn()} />
  </>;
}

beforeEach(() => {
  connection = { phase: 'connected', worker: candidateFixtureStatus };
  sessionCap = undefined;
  engineRecipient = 'openai';
  mocks.discover.mockResolvedValue(undefined);
  mocks.connect.mockResolvedValue(undefined);
  mocks.receipt.mockResolvedValue(null);
  mocks.ready.mockResolvedValue(true);
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.prepare.mockResolvedValue(previews);
  mocks.author.mockImplementation(async (_input: ProjectMethodAuthoringRequest, _signal: AbortSignal, onCall: (call: number) => void) => {
    onCall(1);
    return { status: 'authored', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); vi.resetAllMocks(); });

it('opens mapped controls for an unsupported stale engine look without contacting the paired engine', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const settings = { name: 'Grey Catalogue', request, margin: 0.15, background: '#f2f2f2', shadow: 'remove' } as const;
  const version = await handBuiltMethodVersion(settings);
  const { proof } = await sampleTestProof(await sampleTestVersion());
  const stale = await staleSampleTestLook(version, proof);
  const definition = stale.version.definition;
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local fixture');
  const entry = { stale: true, version: { ...stale.version, provenance: { model: 'engine', route: 'routine' },
    definition: { ...definition, artifact: { ...definition.artifact, capabilityRevision: 'retired' } } },
  proof: { ...stale.proof, parameters: { margin: settings.margin },
    trials: proof.trials.map((trial, index) => ({ ...trial, sample: { ...trial.sample, id: ids[index]! } })) } };
  mocks.readSaved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: settings.name, versions: [entry] }] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.retryStaleLook }));
  await screen.findByText(COPY.retryNeedsSetup);
  const setup = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.retrySetUp });
  await waitFor(() => expect(setup.disabled).toBe(false));
  fireEvent.click(setup);
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('15');
  expect(screen.getByRole('radio', { name: COPY.lightGrey }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.removeShadow }).getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByRole('button', { name: COPY.engineReviewShare })).toBeNull();
  for (const call of [mocks.ready, mocks.discover, mocks.prepare, mocks.author]) expect(call).not.toHaveBeenCalled();
});

it('sends nothing on opening or reviewing and sends exactly the displayed copies once on confirmation', async () => {
  const onAuthored = vi.fn();
  render(<EngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  const review = await screen.findByRole('button', { name: COPY.engineReviewShare });
  const terms = COPY.engineSends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge);
  expect(terms).toContain('with OpenAI');
  expect(terms).toContain('Originals and other photos stay on this device');
  expect(screen.getAllByText(terms)).toHaveLength(1);
  expect(mocks.author).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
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

it('names the image engine once, with one button and the on-device choice, for an unreachable engine, and starts nothing', async () => {
  connection = { phase: 'absent', worker: candidateFixtureStatus };
  const onUseOnDevice = vi.fn();
  const onOpenEngineDoor = vi.fn();
  function Card() {
    const engine = useProjectMethodAuthoringConnection();
    return <ProjectMethodEngineCard engine={engine} lastRun={null} onAuthored={vi.fn()} onBusy={vi.fn()} onOpenEngineDoor={onOpenEngineDoor} onRunChange={vi.fn()}
      onUseOnDevice={onUseOnDevice} project={project} readSource={vi.fn()} request={request} samples={ids} />;
  }
  render(<Card />);
  expect(await screen.findByText(NO_ENGINE.need)).toBeTruthy();
  expect(screen.queryByText(ENGINE.absent)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  expect(screen.queryByText(COPY.engineCap(defaultCap))).toBeNull();
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(mocks.author).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: NO_ENGINE.turnOn }));
  expect(onOpenEngineDoor).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: NO_ENGINE.onDevice }));
  expect(onUseOnDevice).toHaveBeenCalledOnce();
  expect(mocks.author).not.toHaveBeenCalled();
});

it('adds the engine to a count line only while the engine is the one working', () => {
  expect(projectMethodCountLine('3 of 8', true)).toBe('3 of 8 · engine working');
  expect(projectMethodCountLine('3 of 8', false)).toBe('3 of 8');
});

it('shows checking until method readiness settles, then takes the user to on-device settings', async () => {
  let settle!: (ready: boolean) => void;
  mocks.ready.mockReturnValueOnce(new Promise<boolean>(resolve => { settle = resolve; }));
  await openRequest();
  expect(await screen.findByText(ENGINE.methodChecking)).toBeTruthy();
  expect(screen.queryByText(ENGINE.methodUnavailable)).toBeNull();
  settle(false);
  expect(await screen.findByText(ENGINE.methodUnavailable)).toBeTruthy();
  expect(screen.queryByRole('button', { name: ENGINE.checkAgain })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ENGINE.useOnDevice }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider', { name: COPY.margin })));
  expect(screen.queryByText(COPY.engineCap(defaultCap))).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
});

it('discloses and sends the same lower cap when the tab already has a spending limit', async () => {
  sessionCap = 900_000;
  await confirmRun();
  expect(await screen.findByText(COPY.engineCap(900_000))).toBeTruthy();
  await waitFor(() => expect(mocks.author).toHaveBeenCalledOnce());
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ capMicros: 900_000, confirmed: true, recipient: 'openai' });
});

it.each([0, 499_999])('blocks a send that cannot cover one reservation with a tab limit of %i', async maxModelCostMicros => {
  sessionCap = maxModelCostMicros;
  await openRequest();
  expect(await screen.findAllByText(COPY.engineNoBudget)).toHaveLength(1);
  // The description stays: Try on Samples reads it on this device.
  expect(screen.getByRole('textbox', { name: COPY.requestLabel })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);
  expect(screen.queryByRole('button', { name: COPY.engineReviewShare })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.author).not.toHaveBeenCalled();
});

async function confirmRun(onAuthored = vi.fn()) {
  render(<EngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  await screen.findAllByRole('img');
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
}

async function enabledContinue() {
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(ids.length));
  for (const option of document.querySelectorAll('[data-project-method-sample-option][aria-pressed="false"]')) fireEvent.click(option);
  return waitFor(() => {
    const button = screen.getByRole('button', { name: COPY.continue });
    expect(button).toHaveProperty('disabled', false);
    return button;
  });
}

async function openRequest() {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await enabledContinue());
}

it('leads with on-device settings and lets the person try without a name when the engine is unavailable', async () => {
  connection = { ...connection, phase: 'absent' };
  await openRequest();
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('placeholder', COPY.requestDefault);
  expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
  const trySamples = screen.getByRole('button', { name: COPY.tryOnSamples });
  // Try on Samples is portaled to the dialog footer, after the engine status.
  expect(trySamples.compareDocumentPosition(await screen.findByText(NO_ENGINE.need)) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(screen.getByText(COPY.handSummary(COPY.white, 7.5, 'keep', false, 2, 2))).toBeTruthy();
  expect(trySamples).toHaveProperty('disabled', false);
  keySliderTo(screen.getByRole('slider', { name: COPY.margin }), 11.5);
  fireEvent.click(screen.getByRole('radio', { name: COPY.lightGrey }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.removeShadow }));
  const flush = screen.getByRole('checkbox', { name: COPY.anchorClipped });
  expect(document.getElementById(flush.getAttribute('aria-describedby')!)?.textContent)
    .toBe(COPY.anchorClippedHelp + ' ' + COPY.anchorClippedEngineHelp);
  fireEvent.click(flush);
  expect(screen.getByText(COPY.handSummary(COPY.lightGrey, 11.5, 'remove', true, 2, 2))).toBeTruthy();
  expect(mocks.author).not.toHaveBeenCalled();
});

it('keeps the description through a lost connection and sends it only after preview review and confirmation', async () => {
  mocks.author.mockResolvedValueOnce({ status: 'provider-failed', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  await openRequest();
  const description = await screen.findByRole('textbox', { name: COPY.requestLabel });
  fireEvent.change(description, { target: { value: request } });
  expect(screen.getByText(COPY.handTitle).parentElement?.tagName).toBe('DETAILS');
  expect(screen.getByText(COPY.handTitle).parentElement).toHaveProperty('open', false);

  act(() => {
    connection = { ...connection, phase: 'interrupted' };
    connectionListeners.forEach(listener => listener());
  });
  expect(screen.getByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', request);
  expect(screen.queryByText(COPY.engineCap(defaultCap))).toBeNull();
  const localTry = screen.getByRole('button', { name: COPY.tryOnSamples });
  expect(localTry).toHaveProperty('disabled', false);

  act(() => {
    connection = { ...connection, phase: 'connected' };
    connectionListeners.forEach(listener => listener());
  });
  expect(await screen.findByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', request);
  expect(screen.getByText(COPY.engineSends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge))).toBeTruthy();
  expect(screen.getByText(COPY.engineCap(defaultCap))).toBeTruthy();
  expect(screen.getByText(COPY.engineCapHelp)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineReviewShare })).toBeNull();
  expect((await screen.findAllByRole('img')).map(img => img.getAttribute('src'))).toEqual(previews.map(preview => preview.copy.dataUrl));
  const confirm = screen.getByRole('button', { name: COPY.engineConfirm });
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: '  ' } });
  expect(confirm).toHaveProperty('disabled', true);
  expect(mocks.author).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: request } });
  expect(confirm).toHaveProperty('disabled', false);
  fireEvent.click(confirm);
  await screen.findByText(COPY.engineRefusal['provider-failed']);
  expect(mocks.author).toHaveBeenCalledOnce();
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ request, recipient: 'openai', capMicros: 2_000_000, confirmed: true, samples: previews.map(preview => preview.copy) });
});

it('reports the charge at risk and recovers the receipt when a sent call loses its connection', async () => {
  const spend = { calls: 1, actualMicros: 0, unsettledMicros: 500_000 };
  mocks.author.mockImplementationOnce(async (_input, _signal, onCall) => {
    onCall(1);
    throw new Error('disconnected');
  });
  mocks.receipt.mockResolvedValueOnce({ active: false, spend });
  await confirmRun();
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledWith(mocks.author.mock.calls[0]?.[0].runId, expect.any(AbortSignal)));
  expect(await screen.findByText(COPY.engineChargeUnconfirmed)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
});

it('keeps the paid receipt and gives a matching method its own message without reconnecting', async () => {
  const current = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Current method', request });
  mocks.readSaved.mockResolvedValueOnce({ methods: [{ methodId: current.methodId, name: current.definition.name,
    versions: [{ version: current, proof: { trials: ids.map(id => ({ sample: { id } })) } }] }] });
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: current.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.renameTo }), { target: { value: 'Changed name' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.renameContinue }));
  await reviewAndConfirm();
  expect(await screen.findByText(COPY.engineMatchesCurrent)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend({ calls: 1, actualMicros: 1234, unsettledMicros: 0 }))).toBeTruthy();
  expect(mocks.discover).toHaveBeenCalledOnce();
});

async function reviewAndConfirm() {
  // The description is a placeholder until the person types one; the engine is sent only typed words.
  const description = screen.getByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel });
  if (!description.value.trim()) fireEvent.change(description, { target: { value: request } });
  // In the dialog the previews are prepared on this device as the terms show; sharing is the one confirmation.
  await screen.findAllByRole('img');
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
}

it('starts engine samples without a name and suggests the opening words at Save', async () => {
  const authored = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Engine suggestion', request });
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: authored.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  await openRequest();
  const description = 'Bright white background with the shadow still visible';
  fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), { target: { value: description } });
  expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
  await reviewAndConfirm();
  expect(await screen.findByRole('textbox', { name: COPY.nameLabel })).toHaveProperty('value', 'Bright white background with the shadow still');
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ request: description, recipient: 'openai', capMicros: 2_000_000, confirmed: true });
});

it('blocks Escape and the close button while writing and recovers the last receipt after reopening', async () => {
  let settle!: (result: unknown) => void;
  mocks.author.mockImplementationOnce(async (_input, _signal, onCall) => {
    onCall(1);
    return new Promise(resolve => { settle = resolve; });
  });
  const onClose = vi.fn();
  const dialog = <TooltipProvider><ProjectMethodsDialog actions={null} onClose={onClose} project={project} selectedIds={ids} /></TooltipProvider>;
  const first = render(dialog);
  fireEvent.click(await enabledContinue());
  await reviewAndConfirm();
  await screen.findByText(COPY.engineWriting(1));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
  const spend = { calls: 1, actualMicros: 4321, unsettledMicros: 0 };
  settle({ status: 'provider-failed', spend });
  await screen.findByText(COPY.engineSpend(spend));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
  first.unmount();
  render(dialog);
  fireEvent.click(await enabledContinue());
  expect(mocks.receipt).not.toHaveBeenCalled();
  expect(await screen.findByText(COPY.engineLastRun)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(mocks.author).toHaveBeenCalledOnce();
});

it('offers reconnection from the recovered receipt and retains the possible charge while disconnected', async () => {
  connection = { phase: 'found', worker: candidateFixtureStatus };
  render(<Receipt run={{ runId: crypto.randomUUID(), calls: 1, spend: null }} />);
  expect(screen.getByText(COPY.engineInterruptedCharge(1, 500_000))).toBeTruthy();
  // The card's engine line is the one engine door (EngineDoor): its sentence and its one button.
  expect(await screen.findAllByText(DOOR.sentence.found)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: DOOR.action.connect }));
  await screen.findByText(DOOR.sentence.found);
  expect(mocks.connect).toHaveBeenCalledOnce();
  expect(mocks.author).not.toHaveBeenCalled();
});

it('keeps a run active during a busy lookup and automatically recovers the finished receipt', async () => {
  const spend = { calls: 2, actualMicros: 12_345, unsettledMicros: 0 };
  mocks.receipt.mockResolvedValueOnce({ active: true, spend })
    .mockRejectedValueOnce(new GeneralImageWorkerHttpError(429, 'busy'))
    .mockResolvedValueOnce({ active: false, spend });
  render(<Receipt run={{ runId: crypto.randomUUID(), calls: 2, spend: null }} />);
  expect(await screen.findByText(COPY.engineFinishing)).toBeTruthy();
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledTimes(2));
  expect(screen.getByText(COPY.engineFinishing)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineReceiptRetry })).toBeNull();
  expect(await screen.findByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(mocks.receipt).toHaveBeenCalledTimes(3);
});

it('distinguishes an unrecorded paid call from possible preview sharing for token counting', async () => {
  mocks.receipt.mockResolvedValueOnce(null);
  render(<Receipt run={{ runId: crypto.randomUUID(), calls: 0, spend: null }} />);
  expect(await screen.findByText(COPY.engineNoPaidCalls)).toBeTruthy();
  expect(screen.queryByText(COPY.engineInterrupted)).toBeNull();
  expect(screen.getByRole('button', { name: COPY.engineReceiptRetry })).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineDismissReceipt })).toBeNull();
});

it('retains the sent-call charge when a receipt is missing but calls were tracked', async () => {
  mocks.receipt.mockResolvedValueOnce(null);
  render(<Receipt run={{ runId: crypto.randomUUID(), calls: 2, spend: null }} />);
  expect(await screen.findByRole('button', { name: COPY.engineReceiptRetry })).toBeTruthy();
  expect(screen.getByText(COPY.engineInterruptedCharge(2, 1_000_000))).toBeTruthy();
  expect(screen.queryByText(COPY.engineNoPaidCalls)).toBeNull();
});

it('shows the shared checking state while discovery is in flight', async () => {
  connection = { ...connection, phase: 'checking' };
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  expect(await screen.findByText(DOOR.sentence.checking)).toBeTruthy();
  expect(screen.queryByRole('button', { name: ENGINE.showSetup })).toBeNull();
  expect(screen.queryByText(COPY.engineCap(defaultCap))).toBeNull();
});

it('keeps the standalone request step on this device', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
  await openRequest();
  expect(screen.queryByText(COPY.engineTitle)).toBeNull();
  // The form stays a form: the engine sentence appears only if the person reaches for the feature, which this build lacks.
  expect(screen.queryByText(COPY.engineAbsent)).toBeNull();
  expect(document.querySelector('[data-engine-connection], [data-project-method-engine-choice]')).toBeNull();
  // The description is read on this device, so it stays without the engine.
  expect(screen.getByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', '');
  expect(screen.getByRole('slider', { name: COPY.margin })).toBeTruthy();
  expect(mocks.discover).not.toHaveBeenCalled();
  expect(mocks.author).not.toHaveBeenCalled();
});

it.each([[500_000, 500_000], [750_000, 750_000], [3_000_000, 2_000_000]])(
  'shows and sends the tighter cap when Engine Options is set to %i', async (limit, expected) => {
    sessionCap = limit;
    await confirmRun();
    expect(mocks.author).toHaveBeenCalledOnce();
    expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ capMicros: expected });
    expect(await screen.findByText(COPY.engineCap(expected))).toBeTruthy();
    expect(COPY.engineCap(expected)).toContain('$0.50 per step');
  },
);

it('uses a changed engine limit in the visible terms and requires a full reservation to share', async () => {
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  await screen.findAllByRole('img');
  act(() => { sessionCap = 499_999; setupListeners.forEach(listener => listener()); });
  expect(screen.getByText(COPY.engineNoBudget)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  expect(mocks.author).not.toHaveBeenCalled();
  act(() => { sessionCap = 800_000; setupListeners.forEach(listener => listener()); });
  expect(screen.getByText(COPY.engineCap(800_000))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ capMicros: 800_000, confirmed: true, recipient: 'openai' });
});

it('shows one consent screen: previews prepared on this device, what leaves and when, and one Share button', async () => {
  const quiet = vi.fn();
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} readSourceQuietly={quiet}
    request={request} samples={ids} />);
  // The exact copies that would be shared appear without a separate review step, and nothing is sent yet.
  const shown = await screen.findAllByRole('img');
  expect(shown.map(img => img.getAttribute('src'))).toEqual(previews.map(preview => preview.copy.dataUrl));
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(mocks.prepare.mock.calls[0]?.[2]).toBe(quiet);
  expect(screen.queryByRole('button', { name: COPY.engineReviewShare })).toBeNull();
  expect(screen.getByText(COPY.engineSends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge))).toBeTruthy();
  expect(screen.getByText(COPY.engineWhen)).toBeTruthy();
  expect(mocks.author).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
  await waitFor(() => expect(mocks.author).toHaveBeenCalledOnce());
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ samples: previews.map(preview => preview.copy), confirmed: true });
});

it('falls back to Show Sample Previews, which may ask for folder access, when the quiet read fails', async () => {
  mocks.prepare.mockRejectedValueOnce(new Error('Needs folder access'));
  const reader = vi.fn();
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={reader} readSourceQuietly={vi.fn()}
    request={request} samples={ids} />);
  const show = await screen.findByRole('button', { name: COPY.engineReviewShare });
  expect(screen.queryByText(COPY.enginePreviewFailed)).toBeNull();
  fireEvent.click(show);
  await screen.findAllByRole('img');
  expect(mocks.prepare.mock.calls[1]?.[2]).toBe(reader);
  expect(mocks.author).not.toHaveBeenCalled();
});

it.each([
  { limit: defaultCap, calls: 0, actualMicros: 0, copy: COPY.enginePreflightRefused },
  { limit: defaultCap, calls: 1, actualMicros: 510_000, copy: COPY.engineRefusal['cap-exceeded'] },
])('explains a spending stop with $calls paid calls and a $limit cap', async ({ limit, calls, actualMicros, copy }) => {
  sessionCap = limit;
  const spend = { calls, actualMicros, unsettledMicros: 0 };
  mocks.author.mockResolvedValueOnce({ status: 'cap-exceeded', spend });
  await confirmRun();
  expect(await screen.findByText(copy)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.engineOnDevice })).toBeTruthy();
});

it('refuses to send if the run ID cannot be saved for receipt recovery', async () => {
  vi.stubGlobal('sessionStorage', { setItem: () => { throw Error('Storage unavailable'); } });
  await confirmRun();
  expect(mocks.author).not.toHaveBeenCalled();
  expect(await screen.findByText(COPY.engineReceiptStorageFailed)).toBeTruthy();
});

it('aborts Stop, recovers the charge under the same run ID, and opens the on-device settings in one click', async () => {
  let finishAuthor!: (value: unknown) => void;
  const spend = { calls: 1, actualMicros: 510_000, unsettledMicros: 0 };
  mocks.author.mockImplementationOnce(async (_input, _signal, onCall) => {
    onCall(1);
    return new Promise(resolve => { finishAuthor = resolve; });
  });
  let reportCharge!: (value: unknown) => void;
  mocks.receipt.mockImplementationOnce(() => new Promise(resolve => { reportCharge = resolve; }));
  await openRequest();
  const description = 'No grey background and no shadow changes';
  fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), { target: { value: description } });
  await reviewAndConfirm();
  const [input, signal] = mocks.author.mock.calls[0]!;
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineStop }));
  expect(signal.aborted).toBe(true);
  expect(await screen.findByText(COPY.engineStopped)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineDismissReceipt })).toBeNull();
  expect(readLastProjectMethodRun(project.id)).toMatchObject({ runId: input.runId, calls: 1 });
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledWith(input.runId, expect.any(AbortSignal)));
  expect(screen.getByText(COPY.engineRunPending)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineReviewShare })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  expect(mocks.author).toHaveBeenCalledOnce();
  act(() => reportCharge({ active: false, spend }));
  expect(await screen.findByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(readLastProjectMethodRun(project.id)?.spend).toEqual(spend);
  expect(screen.queryByText(COPY.engineRunPending)).toBeNull();
  expect(screen.getByRole('button', { name: COPY.engineReviewShare })).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineOnDevice }));
  expect(document.activeElement).toBe(screen.getByRole('slider', { name: COPY.margin }));
  expect(screen.getByRole('radio', { name: COPY.white }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.keepShadow }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', description);
  expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);
  await act(async () => finishAuthor({ status: 'authored', spend }));
  expect(mocks.trySamples).not.toHaveBeenCalled();
});

it('shows a settled receipt only in this project’s request view and dismisses only that project’s pointer', async () => {
  const spend = { calls: 1, actualMicros: 9000, unsettledMicros: 0 };
  const run = { runId: crypto.randomUUID(), calls: 1, spend };
  const other = { runId: crypto.randomUUID(), calls: 1, spend: { ...spend, actualMicros: 1000 } };
  rememberProjectMethodRun(project.id, run);
  rememberProjectMethodRun('another-project', other);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  const proceed = await enabledContinue();
  expect(screen.queryByText(COPY.engineLastRun)).toBeNull();
  fireEvent.click(proceed);
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(screen.queryByText(COPY.engineSpend(other.spend))).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  expect(screen.queryByText(COPY.engineLastRun)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.click(screen.getByRole('button', { name: COPY.engineDismissReceipt }));
  expect(screen.queryByText(COPY.engineLastRun)).toBeNull();
  expect(readLastProjectMethodRun(project.id)).toBeNull();
  expect(readLastProjectMethodRun('another-project')).toEqual(other);
  expect(mocks.author).not.toHaveBeenCalled();
});

it('prefills default settings after authoring and preserves accepted results through a failed rewrite', async () => {
  const fixture = await sampleTestVersion();
  if (fixture.definition.schema !== 'general-image-method-v6') throw Error('Unexpected method fixture');
  const { definition } = fixture;
  const method = { ...definition,
    artifact: { ...definition.artifact,
      helpers: definition.artifact.helpers.map(helper => helper.op === 'frame-subject' ? { ...helper, margin: 0.134, edgeClipped: 'anchor-flush' } : helper),
      targetProfile: { ...definition.artifact.targetProfile, background: '#f2f2f2', shadow: 'remove' },
    },
  };
  const spend = { calls: 1, actualMicros: 1234, unsettledMicros: 0 };
  mocks.author.mockResolvedValueOnce({ status: 'authored', method, model: 'test-model', spend });
  const { trials: passingTrials } = await sampleTestProof(fixture);
  mocks.trySamples.mockImplementationOnce(async (_project, _version: GeneralImageMethodVersion, _params, refIds: readonly string[], _reader,
    onProgress: (done: number, trial: ProjectSampleTrial) => void) => {
    const trial = passingTrials[0]!;
    const results = refIds.map((refId, index) => index === 0 ? { refId, witness: trial.sample, trial, reason: null } : { refId, witness: null, trial: null, reason: COPY.checkFailed });
    results.forEach((result, index) => onProgress(index + 1, result));
    return results;
  });
  await openRequest();
  fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), { target: { value: request } });
  await reviewAndConfirm();
  expect(await screen.findByRole('heading', { name: COPY.proofTitle })).toBeTruthy();
  expect(screen.queryByText(COPY.engineLastRun)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: COPY.accept }));
  expect(await screen.findByRole('button', { name: COPY.accepted })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.editLookSettings }));

  expect(screen.getByText(COPY.engineLastRun)).toBeTruthy();
  expect(await screen.findByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', request);
  screen.getByText(COPY.handTitle).parentElement?.setAttribute('open', '');
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('13.4');
  expect(screen.getByRole('radio', { name: COPY.lightGrey }).getAttribute('aria-checked')).toBe('true');
  mocks.author.mockResolvedValueOnce({ status: 'provider-failed', spend });
  await reviewAndConfirm();
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineOnDevice }));
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('13.4');
  expect(screen.getByRole('radio', { name: COPY.lightGrey }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.removeShadow }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: COPY.anchorClipped })).toHaveProperty('checked', true);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineReturnToSamples }));
  expect(await screen.findByRole('button', { name: COPY.accepted })).toBeTruthy();
  expect(mocks.trySamples).toHaveBeenCalledOnce();
});

it('keeps edited controls after authoring until the person chooses to use the authored settings', async () => {
  const authored = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Engine suggestion', request,
    margin: 0.14, background: '#f2f2f2', shadow: 'remove', anchorClipped: true });
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: authored.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  await openRequest();
  await screen.findByRole('textbox', { name: COPY.requestLabel });
  screen.getByText(COPY.handTitle).parentElement?.setAttribute('open', '');
  keySliderTo(screen.getByRole('slider', { name: COPY.margin }), 11);
  await reviewAndConfirm();
  expect(await screen.findByRole('heading', { name: COPY.proofTitle })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: COPY.back }));
  await screen.findByRole('textbox', { name: COPY.requestLabel });
  screen.getByText(COPY.handTitle).parentElement?.setAttribute('open', '');
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('11');
  expect(screen.getByRole('radio', { name: COPY.white }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.keepShadow }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: COPY.anchorClipped })).toHaveProperty('checked', false);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineUseAuthoredSettings }));
  expect(Number(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow'))).toBeCloseTo(14);
  expect(screen.getByRole('radio', { name: COPY.lightGrey }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.removeShadow }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: COPY.anchorClipped })).toHaveProperty('checked', true);
});

it('writes the person’s too-small and enlargement choices over the authored Look before the samples are tried', async () => {
  // The engine states its own default enlargement and no too-small choice; the person's explicit choices must win.
  const authored = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Engine suggestion', request });
  if (authored.definition.schema !== 'general-image-method-v6') throw Error('Unexpected method fixture');
  expect(authored.definition.artifact.whenTooSmall).toBeUndefined();
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: authored.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  mocks.trySamples.mockResolvedValueOnce([]);
  await openRequest();
  await screen.findByRole('textbox', { name: COPY.requestLabel });
  screen.getByText(COPY.handTitle).parentElement?.setAttribute('open', '');
  // A 1200 square is larger than these photos, so the too-small choice shows. The size Select needs pointer capture.
  const polyfilled = ['hasPointerCapture', 'releasePointerCapture', 'setPointerCapture', 'scrollIntoView'] as const;
  for (const key of polyfilled) Object.defineProperty(Element.prototype, key, { configurable: true, value: () => false });
  try {
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: COPY.resultSizeLabel }));
    await user.click(await screen.findByRole('option', { name: COPY.squareSize(1200) }));
  } finally { for (const key of polyfilled) Reflect.deleteProperty(Element.prototype, key); }
  fireEvent.click(await screen.findByRole('radio', { name: COPY.whenTooSmallKeepSize }));
  fireEvent.click(screen.getByRole('button', { name: COPY.enlargementAdjust }));
  // The shared Slider is a Radix thumb: step it by 0.05 with the arrow keys up to 1.5.
  const enlargement = screen.getByRole('slider', { name: new RegExp(COPY.enlargementSliderLabel) });
  const steps = Math.round((1.5 - Number(enlargement.getAttribute('aria-valuenow'))) / 0.05);
  for (let index = 0; index < Math.abs(steps); index += 1) fireEvent.keyDown(enlargement, { key: steps > 0 ? 'ArrowRight' : 'ArrowLeft' });
  await reviewAndConfirm();
  await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledOnce());
  const tried = mocks.trySamples.mock.calls[0]![1] as GeneralImageMethodVersion;
  if (tried.definition.schema !== 'general-image-method-v6') throw Error('Unexpected tried version');
  expect(tried.provenance.model).toBe('test-model');
  expect(tried.definition.artifact).toMatchObject({ whenTooSmall: 'keep-size', maxEnlargement: 1.5, keepSizeMinFill: 0.5 });
});

it('restores a finished uncertain charge on reopen and dismisses only the tab’s receipt', async () => {
  const runId = crypto.randomUUID();
  const spend = { calls: 1, actualMicros: 0, unsettledMicros: 500_000 };
  rememberProjectMethodRun(project.id, { runId, calls: 1, spend });
  mocks.receipt.mockResolvedValueOnce({ active: false, spend });
  const first = render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await enabledContinue());
  expect(await screen.findByText(COPY.engineChargeUnconfirmed)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(readLastProjectMethodRun(project.id)).toMatchObject({ runId, spend, finished: true });

  first.unmount();
  await openRequest();
  expect(screen.getByText(COPY.engineChargeUnconfirmed)).toBeTruthy();
  // The suggested description is only a placeholder: nothing is shared until the person types one.
  expect(await screen.findByRole('button', { name: COPY.engineConfirm })).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: request } });
  expect(screen.getByRole('button', { name: COPY.engineConfirm })).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineDismissReceipt }));
  expect(screen.queryByText(COPY.engineChargeUnconfirmed)).toBeNull();
  expect(readLastProjectMethodRun(project.id)).toBeNull();
  expect(mocks.receipt).toHaveBeenCalledOnce();
  expect(mocks.author).not.toHaveBeenCalled();
});

it.each([['agy-cli', 'Google via Antigravity'], ['codex-cli', 'OpenAI via Codex']] as const)('names %s as the recipient before sharing and sends the request confirmed for it', async (recipient, name) => {
  engineRecipient = recipient;
  // A signed-in CLI is not metered, so a spending limit below the OpenAI step price still allows it.
  sessionCap = 100_000;
  const copy = projectMethodEngineRecipientCopy(recipient);
  const onAuthored = vi.fn();
  render(<EngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  const review = await screen.findByRole('button', { name: COPY.engineReviewShare });
  const terms = copy.sends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge);
  expect(terms).toContain(`with ${name}.`);
  expect(terms).toContain(`up to ${PROJECT_METHOD_AUTHORING.previewEdge} px`);
  expect(terms).toContain('Originals and other photos stay on this device');
  expect(screen.getAllByText(terms)).toHaveLength(1);
  expect(screen.queryByText(COPY.engineSends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge))).toBeNull();
  expect(screen.getByText(copy.cap(sessionCap))).toBeTruthy();
  expect(copy.cap(sessionCap)).toContain(name);
  expect(copy.cap(sessionCap)).not.toContain('$');
  expect(screen.queryByText(COPY.engineNoBudget)).toBeNull();
  fireEvent.click(review);
  await screen.findAllByRole('img');
  expect(mocks.author).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
  await waitFor(() => expect(onAuthored).toHaveBeenCalledOnce());
  expect(mocks.author.mock.calls[0]?.[0]).toEqual({ version: PROJECT_METHOD_AUTHORING.version, runId: expect.any(String), request,
    samples: previews.map(preview => preview.copy), recipient, confirmed: true, capMicros: 100_000 });
  expect(readLastProjectMethodRun(project.id)).toMatchObject({ recipient, finished: true });
});

it('reports a refusal from a signed-in CLI engine in that recipient’s name', async () => {
  engineRecipient = 'agy-cli';
  mocks.author.mockResolvedValue({ status: 'provider-failed', spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 } });
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineConfirm }));
  const refusal = projectMethodEngineRecipientCopy('agy-cli').refusal['provider-failed'];
  expect(refusal).toContain('Google via Antigravity');
  expect(await screen.findByText(refusal)).toBeTruthy();
  expect(screen.queryByText(COPY.engineRefusal['provider-failed'])).toBeNull();
});

it('describes an interrupted signed-in CLI run without an OpenAI charge and keeps its recipient through recovery', async () => {
  const runId = '00000001-0000-4000-8000-000000000000';
  rememberProjectMethodRun(project.id, { runId, calls: 1, spend: null, recipient: 'agy-cli' });
  expect(readLastProjectMethodRun(project.id)).toEqual({ runId, calls: 1, spend: null, recipient: 'agy-cli' });
  mocks.receipt.mockResolvedValue(null);
  const copy = projectMethodEngineRecipientCopy('agy-cli');
  render(<Receipt run={readLastProjectMethodRun(project.id)!} />);
  expect(await screen.findByText(copy.interruptedCharge(1, 0))).toBeTruthy();
  expect(copy.interruptedCharge(1, 0)).toContain('Google via Antigravity');
  expect(screen.queryByText(COPY.engineInterruptedCharge(1, 500_000))).toBeNull();
});

it('reads a saved run without a recipient, or with an unknown one, as an OpenAI run', () => {
  const runId = '00000001-0000-4000-8000-000000000000';
  sessionStorage.setItem(`gimpshop.projectMethodAuthoring.v1:${project.id}`, JSON.stringify({ runId, calls: 1, spend: null }));
  expect(readLastProjectMethodRun(project.id)).toEqual({ runId, calls: 1, spend: null });
  sessionStorage.setItem(`gimpshop.projectMethodAuthoring.v1:${project.id}`, JSON.stringify({ runId, calls: 1, spend: null, recipient: 'gemini' }));
  expect(readLastProjectMethodRun(project.id)).toEqual({ runId, calls: 1, spend: null });
});

it('keeps every OpenAI sentence unchanged', () => {
  const copy = projectMethodEngineRecipientCopy('openai');
  expect(copy.sends(3, 1024)).toBe(COPY.engineSends(3, 1024));
  expect(copy.cap(900_000)).toBe(COPY.engineCap(900_000));
  expect([copy.capHelp, copy.noBudget, copy.stopped, copy.preflightRefused, copy.noPaidCalls, copy.chargeUnconfirmed, copy.recovering])
    .toEqual([COPY.engineCapHelp, COPY.engineNoBudget, COPY.engineStopped, COPY.enginePreflightRefused, COPY.engineNoPaidCalls, COPY.engineChargeUnconfirmed, COPY.engineRecovering]);
  expect(copy.refusal).toBe(COPY.engineRefusal);
});


it('has one main button on the request step: the footer runs the engine, and Try on Samples is a plain button', async () => {
  await openRequest();
  const description = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel });
  expect(description.value).toBe('');
  expect(description.placeholder).toBe(COPY.requestDefault);
  const footer = () => document.querySelector('[data-project-method-request-footer]')!;
  await screen.findAllByRole('img');
  const confirm = screen.getByRole('button', { name: COPY.engineConfirm });
  expect(footer().contains(confirm)).toBe(true);
  // Nothing is sent for the placeholder.
  expect(confirm).toHaveProperty('disabled', true);
  const primaries = () => [...document.querySelectorAll('button')].filter(button => button.className.startsWith(PRIMARY));
  expect(primaries()).toEqual([confirm]);
  const tryButton = screen.getByRole('button', { name: COPY.tryOnSamples });
  expect(footer().contains(tryButton)).toBe(false);
  expect(tryButton.closest('details')).not.toBeNull();
  fireEvent.change(description, { target: { value: request } });
  expect(confirm).toHaveProperty('disabled', false);
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.author).toHaveBeenCalledOnce());
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ request, confirmed: true, samples: previews.map(preview => preview.copy) });
});

it('keeps the single primary in the footer when the engine cannot write, and reads the typed words back before trying', async () => {
  connection = { ...connection, phase: 'absent' };
  await openRequest();
  const footer = document.querySelector('[data-project-method-request-footer]')!;
  const tryButton = screen.getByRole('button', { name: COPY.tryOnSamples });
  expect(footer.contains(tryButton)).toBe(true);
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: 'light grey background, a bit more room, soft shadow' } });
  fireEvent.click(tryButton);
  expect((await screen.findByText('Light grey background · more room · soft shadow')).getAttribute('role')).toBe('status');
  // Reading the words back applies them and then tries the samples, so the Look form is gone once the Check step opens.
  // Wait for that step, go back, and read the applied settings from the form that returns.
  await screen.findByText(COPY.sampleCheckProgress(ids.length, ids.length));
  await screen.findByText(COPY.acceptRemainingNone);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect((await screen.findByRole('radio', { name: COPY.lightGrey })).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.addShadow }).getAttribute('aria-checked')).toBe('true');
  expect(mocks.author).not.toHaveBeenCalled();
});

const learning = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-engine-learning]');
const stubReducedMotion = (reduce: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
  addEventListener: vi.fn(), removeEventListener: vi.fn() }));

it('draws the sample fan converging on the method glyph: tints before previews, light while writing, a check when done', async () => {
  stubReducedMotion(false);
  let finish = (_: unknown) => {};
  mocks.author.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { container } = render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  await screen.findByRole('button', { name: COPY.engineReviewShare });
  expect(learning(container)?.dataset.engineLearning).toBe('idle');
  expect(container.querySelectorAll('[data-engine-learning-thumb="tint"]')).toHaveLength(3);
  expect(container.querySelectorAll('[data-engine-learning-line]')).toHaveLength(3);
  expect(container.querySelector('[data-engine-learning-light]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineReviewShare }));
  await screen.findByRole('button', { name: COPY.engineConfirm });
  expect(container.querySelectorAll('[data-engine-learning-thumb="preview"]')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
  await waitFor(() => expect(learning(container)?.dataset.engineLearning).toBe('working'));
  expect(container.querySelectorAll('[data-engine-learning-light]')).toHaveLength(3);
  expect(container.querySelector('animateMotion')).not.toBeNull();
  await act(async () => { finish({ status: 'authored', spend: { calls: 1, actualMicros: 1, unsettledMicros: 0 } }); });
  await waitFor(() => expect(learning(container)?.dataset.engineLearning).toBe('done'));
  expect(container.querySelector('[data-engine-learning-check]')).not.toBeNull();
  expect(container.querySelector('[data-engine-learning-light]')).toBeNull();
});

it('shows a warning glyph with dashed lines when the engine fails, and keeps everything still under reduced motion', async () => {
  stubReducedMotion(true);
  mocks.author.mockResolvedValueOnce({ status: 'provider-failed', spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 } });
  const { container } = render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineConfirm }));
  await waitFor(() => expect(learning(container)?.dataset.engineLearning).toBe('failed'));
  expect(container.querySelector('[data-engine-learning-warn]')).not.toBeNull();
  for (const line of container.querySelectorAll('[data-engine-learning-line]')) expect(line.getAttribute('stroke-dasharray')).toBe('2 3');
  expect(container.querySelector('animateMotion, animateTransform')).toBeNull();
  expect(learning(container)?.getAttribute('aria-hidden')).toBe('true');
});

it('opens the Engine Door dialog from Turn On Engine in ProjectMethodsDialog when absent without calling connect or closing the dialog', async () => {
  connection = { ...connection, phase: 'absent' };
  const onClose = vi.fn();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={onClose} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await enabledContinue());
  const turnOn = await screen.findByRole('button', { name: NO_ENGINE.turnOn });
  expect(screen.queryByRole('dialog', { name: DOOR.title })).toBeNull();

  fireEvent.click(turnOn);
  const door = await screen.findByRole('dialog', { name: DOOR.title });
  expect(door.getAttribute('data-engine-door-popover')).toBe('true');
  expect(mocks.connect).not.toHaveBeenCalled();

  // Interacting inside the Engine Door popover must keep ProjectMethodsDialog open.
  const showCommand = await screen.findByRole('button', { name: DOOR.action.showCommand });
  fireEvent.pointerDown(showCommand);
  fireEvent.click(showCommand);
  expect(door.querySelector('[data-engine-command]')).not.toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  // Pressing Escape closes the Engine Door without dismissing ProjectMethodsDialog.
  fireEvent.keyDown(door, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: DOOR.title })).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
});
