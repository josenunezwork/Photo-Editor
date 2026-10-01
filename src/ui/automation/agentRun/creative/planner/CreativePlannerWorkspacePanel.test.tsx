// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeWorkspaceSessionContextV1, CreativeWorkspaceSessionControllerV1 } from '@/automationRuntime/creativeSessionCoordinator';
import type { CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { initialCandidateFixture, sourceFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { CreativePlannerWorkspacePanel } from './CreativePlannerWorkspacePanel';
import { CREATIVE_PLANNER_UI_COPY as COPY, creativePlannerPreviewLabel } from './creativePlannerUiCopy';
import { CREATIVE_PLANNER_WORKSPACE_COPY as WORKSPACE } from './creativePlannerWorkspaceCopy';

const keys = vi.hoisted(() => ({ listing: vi.fn(), read: vi.fn(), save: vi.fn(), forget: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ MIN_PROVIDER_KEY_CHARS: 20, MAX_PROVIDER_KEY_CHARS: 512, readStoredProviderListing: keys.listing, getProviderKey: keys.read, setProviderKey: keys.save, forgetProviderKey: keys.forget }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true }));
const candidates = [{ templateId: 'temperature-v1' as const, temperaturePermille: 180 }, { templateId: 'exposure-v1' as const, exposureMilliEv: 300 }];
async function fixture() {
  const bytes = encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([200, 100, 20, 255, 80, 150, 220, 255]) });
  const digest = await sha256Bytes(bytes);
  let context: CreativeWorkspaceSessionContextV1 = { source: sourceFixture(), sourceDigest: 'source-1', sessionId: 'session-1', intentRevision: 1, sequence: 1,
    assignmentId: 'assignment-1', candidate: initialCandidateFixture(), reference: initialCandidateFixture(), treatment: null, lightBalance: null, lastSettlement: null, correctionContext: null, retainedCandidates: [] };
  const listeners = new Set<() => void>();
  const controller: CreativeWorkspaceSessionControllerV1 = {
    getContext: () => context, getView: () => ({ phase: 'preview-ready', actions: {}, regionStatus: 'none', preservationStatus: 'not-requested', refusal: null, displayedBinding: null, draftBinding: null } as CreativeSessionViewV1),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    captureImage: vi.fn(async role => ({ blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }), part: { partId: role, role, candidateId: role === 'current' ? null : context.candidate!.identity.candidateId, digest, width: 2, height: 1 } })),
    previewTreatment: vi.fn(async () => { context = { ...context, sessionId: context.sessionId + '-next', sequence: context.sequence + 1 }; for (const listener of listeners) listener(); return true; }),
    observeSettlementUndo: vi.fn(() => false), createDirectionsHost: () => null,
    previewCorrection: vi.fn(async () => true), dispatch: vi.fn(async () => true), selectLocalReference: vi.fn(async () => true), dispose: vi.fn(),
  };
  return controller;
}
function presentImages() {
  for (const image of screen.getAllByRole('img')) {
    Object.defineProperties(image, { naturalWidth: { value: 2, configurable: true }, naturalHeight: { value: 1, configurable: true } }); fireEvent.load(image);
  }
}
async function chooseAndArm() {
  fireEvent.click(screen.getByTestId('agent-run-source-disclosure').querySelector('summary')!);
  fireEvent.click(await screen.findByTestId('agent-run-source-openai-browser'));
  fireEvent.click(screen.getByTestId('agent-browser-provider-disclosure').querySelector('summary')!);
  fireEvent.click(screen.getByTestId('agent-browser-provider-arm-input'));
  await waitFor(() => expect((screen.getByTestId('agent-browser-provider-arm-input') as HTMLInputElement).checked).toBe(true));
}
beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob); vi.stubGlobal('crypto', webcrypto);
  keys.listing.mockResolvedValue({ status: 'listed', providers: ['openai'] }); keys.read.mockResolvedValue('fixture-only-test-key-12345'); keys.save.mockResolvedValue(undefined); keys.forget.mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('creative workspace provider controls and actual admitted request path', () => {
  it('requires Arm and exact sharing, selects A then B, and labels unavailable measurements', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tools: { parameters: { properties: { requestId: { enum: string[] } } } }[] };
      const requestId = body.tools[0]!.parameters.properties.requestId.enum[0];
      return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: 'creative_candidate_reply', arguments: JSON.stringify({ version: 'creative-candidates-v1', requestId, candidates }) }] }), { headers: { 'Content-Type': 'application/json' } });
    }); vi.stubGlobal('fetch', fetcher);
    const controller = await fixture(); render(<CreativePlannerWorkspacePanel controller={controller} goal="An intimate evening" />);
    await waitFor(() => expect(keys.listing).toHaveBeenCalled());
    expect(fetcher).not.toHaveBeenCalled(); expect(keys.read).not.toHaveBeenCalled();
    await chooseAndArm(); expect(fetcher).not.toHaveBeenCalled(); expect(keys.read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    const send = await screen.findByRole('button', { name: COPY.requestDirections });
    expect(fetcher).not.toHaveBeenCalled(); presentImages(); fireEvent.click(send);
    fireEvent.click(await screen.findByRole('button', { name: creativePlannerPreviewLabel(candidates[0]!, 0) }));
    await screen.findByText(COPY.selected);
    fireEvent.click(screen.getByRole('button', { name: creativePlannerPreviewLabel(candidates[1]!, 1) }));
    await waitFor(() => expect(controller.previewTreatment).toHaveBeenCalledTimes(2));
    expect(fetcher).toHaveBeenCalledTimes(1); expect(keys.read).toHaveBeenCalledTimes(1);
    expect(screen.getByText(WORKSPACE.measurementsUnavailable)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.prepareCritique }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('stops the checked canvas controller when an audition is cancelled before its frame arrives', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tools: { parameters: { properties: { requestId: { enum: string[] } } } }[] };
      return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'pending-preview', name: 'creative_candidate_reply', arguments: JSON.stringify({ version: 'creative-candidates-v1', requestId: body.tools[0]!.parameters.properties.requestId.enum[0], candidates }) }] }), { headers: { 'Content-Type': 'application/json' } });
    }));
    const controller = await fixture(); let finish!: (shown: boolean) => void;
    vi.mocked(controller.previewTreatment).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<CreativePlannerWorkspacePanel controller={controller} goal="Warm" />);
    await waitFor(() => expect(keys.listing).toHaveBeenCalled()); await chooseAndArm();
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    const send = await screen.findByRole('button', { name: COPY.requestDirections }); presentImages(); fireEvent.click(send);
    fireEvent.click(await screen.findByRole('button', { name: creativePlannerPreviewLabel(candidates[0]!, 0) }));
    await waitFor(() => expect(controller.previewTreatment).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'stop' });
    finish(true); await waitFor(() => expect(screen.getByText(COPY.cancelled)).toBeTruthy());
    expect(screen.queryByText(COPY.selected)).toBeNull();
  });
  it('keeps its provider radios separate from the surrounding Agent Run source', async () => {
    const controller = await fixture();
    render(<><input aria-label="surrounding source" type="radio" name="agent-run-source" defaultChecked /><CreativePlannerWorkspacePanel controller={controller} goal="Warm" /></>);
    await waitFor(() => expect(keys.listing).toHaveBeenCalled()); await chooseAndArm();
    expect((screen.getByLabelText('surrounding source') as HTMLInputElement).checked).toBe(true);
  });
  it('withdraws an armed request when the goal changes without reading the key', async () => {
    const controller = await fixture(); const view = render(<CreativePlannerWorkspacePanel controller={controller} goal="Warm" />);
    await waitFor(() => expect(keys.listing).toHaveBeenCalled()); await chooseAndArm();
    view.rerender(<CreativePlannerWorkspacePanel controller={controller} goal="Cool" />);
    expect((screen.getByTestId('agent-browser-provider-arm-input') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: COPY.prepareDirections }) as HTMLButtonElement).disabled).toBe(true);
    expect(keys.read).not.toHaveBeenCalled();
  });
});
