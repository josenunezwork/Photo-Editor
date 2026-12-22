// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { Blob as NodeBlob } from 'node:buffer';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentControllerV1, CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativePartnerProviderRequestV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { createCreativePartnerProviderHostV1 } from '@/ui/canvas/agent/partner/creativePartnerProviderHost';
import { AskExperience } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { ASK_LIVE_LINE_COPY } from './askLiveLineCopy';

/*
 * Over the real coordinator, allowance and sharing review; only the photo work and the provider's answer are stand-ins.
 * A fixture view leaves sending enabled whatever the runtime would do, and hides exactly what these tests are about.
 */
const wire = vi.hoisted(() => ({ turn: vi.fn() }));
vi.mock('@/lib/automation/provider/creativePartnerBrowserTurn', () => ({ runCreativePartnerBrowserTurnV1: wire.turn }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({
  ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true,
}));
type Turn = Parameters<typeof import('@/lib/automation/provider/creativePartnerBrowserTurn').runCreativePartnerBrowserTurnV1>[0];

const STOPPED = 'Stopped. Continue, or type a new request.';
const sent: CreativePartnerProviderRequestV1[] = [];
beforeEach(() => {
  sent.length = 0;
  // jsdom's Blob cannot be read back, so no prepared image would ever pass its own check.
  vi.stubGlobal('Blob', NodeBlob);
  // Reserves and charges as the real transport does, then never answers: every request is still running when stopped.
  wire.turn.mockImplementation(async ({ prepared, coverage }: Turn) => {
    const lease = coverage.reserve(prepared.request, prepared.payloadDigest);
    if (!lease || !coverage.beginDispatch(lease)) return { code: 'refused', reason: 'permission-required' };
    sent.push(prepared.request);
    return new Promise(() => undefined);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function setup(route: 'local' | 'model' = 'local') {
  const source = creativeAssignmentSourceFixtureV1();
  let controller: CreativeAssignmentControllerV1 | null = null;
  const hold = { render: false };
  const interpret = vi.fn<CreativeAssignmentStagePortsV1['interpret']>(async request => interpretCreativeAssignmentLocallyV1(request));
  const local: CreativeAssignmentStagePortsV1 = {
    observe: async request => ({ code: 'observed', source: request.attempt.source }), interpret,
    propose: async request => {
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${request.attempt.attemptId}`,
        parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
      return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
    },
    render: async (request, signal) => {
      if (hold.render) return new Promise(resolve => { signal.addEventListener('abort', () => resolve({ code: 'refused', reason: 'cancelled' })); });
      const frame = { frameId: `frame-${request.draft.branchId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
        attempt: request.attempt, renderGeneration: 1, quality: 'exact' as const };
      return { code: 'draft-ready', draft: request.draft, frame, evidence: [{ evidenceId: `proof-${frame.frameId}`,
        binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: 1, quality: 'exact', contextManifestDigest: null },
        clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null }] };
    },
    evaluate: async request => ({ code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
    dismissPreview: vi.fn(), release: vi.fn(),
  };
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([130, 120, 110, 255]) });
  const digest = await sha256Bytes(png);
  const dataUrl = 'data:image/png;base64,' + btoa(String.fromCharCode(...png));
  let part = 0;
  const provider = createCreativePartnerProviderHostV1({ localStages: local, isCurrent: () => true,
    getAssignment: () => controller!.client.getView(),
    onCoverageChanged: () => controller?.host.notify({ type: 'coverage-changed', allowance: provider.composition.coverage.getSnapshot() }),
    continueReviewed: () => { controller!.client.dispatch({ type: 'continue' }); },
    capture: async (request, role) => { const partId = `part-${++part}`; return {
      code: 'captured', isCurrent: () => true, capture: { partId, dataUrl },
      part: { partId, role, source: { ...request.attempt.source }, branchId: null, frameId: null, digest, width: 1, height: 1, bytes: png.length } }; } });
  const made = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    stages: provider.composition.stages, coverage: provider.composition.coverage, getOrigin: () => provider.composition.getOrigin(),
    onSharingNeeded: request => { void provider.sharingNeeded(request); } });
  controller = made;
  provider.bindSource(source);
  if (route === 'model') provider.controls.setRoute('model');
  const { client } = made;
  client.subscribe(() => provider.assignmentChanged());
  function Host() {
    const view = useSyncExternalStore(client.subscribe, client.getView);
    const [draft, setDraft] = useState<Parameters<typeof AskExperience>[0]['draft']>({ text: '', context: null });
    const [words, setWords] = useState<readonly string[]>([]);
    return <AskExperience view={view} draft={draft} onDraftChange={setDraft} onKeep={vi.fn()}
      onInput={input => {
        const result = client.dispatch(input);
        if ((input.type === 'submit' || input.type === 'steer') && result.code !== 'refused') {
          setWords(current => [...current, input.text]); setDraft({ text: '', context: null });
        }
        return result;
      }}
      presentation="column" activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()}
      messages={words.map((text, index) => ({ id: `request-${index}`, role: 'user' as const, text }))} />;
  }
  render(<Host />);
  const ask = async (text: string) => {
    const box = screen.getByRole('textbox');
    await act(async () => { fireEvent.change(box, { target: { value: text } }); });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
  };
  const press = async (name: string) => { const control = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(control); }); };
  const stop = async () => { await screen.findByRole('button', { name: ASK_LIVE_LINE_COPY.stopThisRequest }); await passSwapHold(); await press(ASK_LIVE_LINE_COPY.stopThisRequest); await waitFor(() => expect(client.getView().execution).toBe('stopped')); };
  const approve = async () => {
    await waitFor(() => expect(provider.controls.getView().review).not.toBeNull());
    await act(async () => { expect(provider.controls.approve(provider.controls.getView().review!.reviewId)).toBe(true); });
  };
  return { client, interpret, hold, provider, ask, press, stop, approve };
}
const shown = (text: string) => screen.queryAllByText(text).filter(node => !node.closest('.sr-only'));
const button = (name: string) => screen.queryByRole('button', { name });

it('after Stop, a typed request starts and the stopped one is gone', async () => {
  const f = await setup();
  f.hold.render = true;
  await f.ask('brighten it');
  await waitFor(() => expect(f.client.getView().execution).toBe('rendering'));
  await f.stop();
  await waitFor(() => expect(shown(STOPPED)).toHaveLength(1));
  expect(screen.queryByText(ASK_REFUSAL_COPY.cancelled)).toBeNull();
  expect(button(ASK_COPY.resume)).not.toBeNull();
  expect(button(ASK_COPY.tryAgain)).toBeNull();

  f.hold.render = false;
  await f.ask('make it warmer');
  await waitFor(() => expect(f.client.getView().execution).toBe('idle'));
  expect(f.interpret.mock.calls.map(([request]) => (request as { text: string }).text)).toEqual(['brighten it', 'make it warmer']);
  expect(f.client.getView().currentDraft?.graph.operations.map(operation => operation.kind)).toEqual(['temperature']);
  await waitFor(() => expect(shown(STOPPED)).toHaveLength(0));
  expect(button(ASK_COPY.resume)).toBeNull();
});

it('after Stop, Continue sits directly under the stopped sentence, once, and not in the band above the thread', async () => {
  const f = await setup();
  f.hold.render = true;
  await f.ask('brighten it');
  await waitFor(() => expect(f.client.getView().execution).toBe('rendering'));
  await f.stop();
  await waitFor(() => expect(shown(STOPPED)).toHaveLength(1));
  const row = shown(STOPPED)[0]!.closest('[data-ask-outcome="true"]');
  expect(row).not.toBeNull();
  expect(screen.getAllByRole('button', { name: ASK_COPY.resume })).toHaveLength(1);
  expect(row!.contains(button(ASK_COPY.resume))).toBe(true);
  // The stop glyph, and Continue as a chip, the shape Try Again has in the same seat.
  expect(row!.querySelector('[data-ask-outcome-mark]')!.getAttribute('data-ask-outcome-mark')).toBe('stopped');
  expect(button(ASK_COPY.resume)!.className).toContain('rounded-full');
});

it('after Stop, Continue still runs the stopped request', async () => {
  const f = await setup();
  f.hold.render = true;
  await f.ask('brighten it');
  await waitFor(() => expect(f.client.getView().execution).toBe('rendering'));
  await f.stop();
  f.hold.render = false;
  await f.press(ASK_COPY.resume);
  await waitFor(() => expect(f.client.getView().execution).toBe('idle'));
  expect(f.client.getView().currentDraft?.graph.operations.map(operation => operation.kind)).toEqual(['exposure']);
});

it('after Stop, a request for the provider is reviewed before anything is sent, and spending carries over', async () => {
  const f = await setup('model');
  await f.ask('brighten it');
  await f.approve();
  await waitFor(() => expect(sent).toHaveLength(1));
  await f.stop();
  expect(f.client.getView().allowance).toMatchObject({ status: 'revoked', requestsSpent: 1 });

  // The very words the revoked allowance covered: only a fresh review may send them again.
  await f.ask('brighten it');
  await waitFor(() => expect(f.provider.controls.getView().review).not.toBeNull());
  expect(f.client.getView().decision?.kind).toBe('permission');
  expect(button(ASK_COPY.resume)).toBeNull();
  expect(button(ASK_COPY.tryAgain)).toBeNull();
  expect(sent).toHaveLength(1);
  expect(f.client.getView().allowance).toMatchObject({ status: 'revoked', requestsSpent: 1 });

  await f.approve();
  await waitFor(() => expect(sent).toHaveLength(2));
  await f.stop();
  expect(f.client.getView().allowance).toMatchObject({ requestsSpent: 2, requestsLimit: 6 });
});

/** Waits long enough for anything Ask would send by itself. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
const declineReview = async (f: Awaited<ReturnType<typeof setup>>) => {
  await waitFor(() => expect(f.provider.controls.getView().review).not.toBeNull());
  // The two steps of the review's own Cancel button.
  await act(async () => { f.provider.controls.cancel(); f.client.dispatch({ type: 'stop' }); });
  await waitFor(() => expect(f.client.getView().execution).toBe('stopped'));
};

it('answers an engine-only request with offers and sends none of its own words', async () => {
  const f = await setup();
  const texts = () => f.interpret.mock.calls.map(([request]) => (request as { text: string }).text);
  await f.ask('Replace the background with a beach at sunset');
  await waitFor(() => expect(document.querySelector('[data-ask-engine-needed]')).not.toBeNull());
  await settle();
  expect(texts()).toEqual(['Replace the background with a beach at sunset']);
  expect(document.querySelectorAll('[data-ask-offer]')).toHaveLength(2);
  await f.ask('brighten it');
  await settle();
  expect(texts().slice(1)).toEqual(['brighten it']);
});

it.each(['brighten it', 'make it warmer'])('Continue after declining the review of "%s" raises that review again and sends nothing', async words => {
  const f = await setup('model');
  await f.ask('brighten it'); await f.approve();
  await waitFor(() => expect(sent).toHaveLength(1));
  await f.stop();
  await f.ask(words);
  await declineReview(f);
  await f.press(ASK_COPY.resume);
  await waitFor(() => expect(f.provider.controls.getView().review?.scope.selectedText).toContain(words));
  await settle();
  expect(sent).toHaveLength(1);
  expect(f.client.getView().allowance).toMatchObject({ status: 'revoked', requestsSpent: 1 });
});

it('Continue after the provider was switched asks for the provider now chosen', async () => {
  const f = await setup('model');
  await f.ask('brighten it'); await f.approve();
  await waitFor(() => expect(sent).toHaveLength(1));
  await f.stop();
  const other = sent[0]!.provider === 'openai' ? 'gemini' : 'openai';
  await act(async () => { f.provider.controls.setProvider(other); });
  await f.press(ASK_COPY.resume);
  await waitFor(() => expect(f.provider.controls.getView().review?.scope.provider).toBe(other));
  await settle();
  expect(sent).toHaveLength(1);
});

it('after Stop, Continue and Stop again, the review of new words shares only them', async () => {
  const f = await setup('model');
  await f.ask('brighten it'); await f.approve();
  await waitFor(() => expect(sent).toHaveLength(1));
  await f.stop();
  await f.press(ASK_COPY.resume);
  await waitFor(() => expect(sent).toHaveLength(2));
  await f.stop();
  await f.ask('make it warmer');
  await waitFor(() => expect(f.provider.controls.getView().review).not.toBeNull());
  expect(f.provider.controls.getView().review?.scope).toMatchObject({ selectedText: ['make it warmer'], operations: ['temperature'] });
  await f.approve();
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(sent[2]).toMatchObject({ text: 'make it warmer', operations: ['temperature'] });
  await f.stop();
  expect(f.client.getView().allowance.requestsSpent).toBe(3);
});

it('Stop with nothing running says nothing stopped and offers no Continue', async () => {
  const f = await setup();
  await f.ask('brighten it');
  await waitFor(() => expect(f.client.getView().currentDraft).not.toBeNull());
  await waitFor(() => expect(f.client.getView().execution).toBe('idle'));
  await act(async () => { f.client.dispatch({ type: 'stop' }); });
  await settle();
  expect(shown(STOPPED)).toHaveLength(0);
  expect(button(ASK_COPY.resume)).toBeNull();
});

it('Stop after a failed request leaves the reason and Try Again, which asks before it sends', async () => {
  const f = await setup('model');
  wire.turn.mockImplementationOnce(async ({ prepared, coverage }: Turn) => {
    const lease = coverage.reserve(prepared.request, prepared.payloadDigest)!;
    coverage.beginDispatch(lease);
    sent.push(prepared.request);
    coverage.settle(lease, 'provider-unavailable');
    return { code: 'refused', reason: 'provider-unavailable' };
  });
  await f.ask('brighten it'); await f.approve();
  await screen.findByRole('button', { name: ASK_COPY.tryAgain });
  await act(async () => { f.client.dispatch({ type: 'stop' }); });
  await settle();
  expect(shown(ASK_REFUSAL_COPY['provider-unavailable'])).toHaveLength(1);
  expect(f.client.getView().allowance).toMatchObject({ status: 'revoked', requestsSpent: 1 });

  await f.press(ASK_COPY.tryAgain);
  await waitFor(() => expect(f.provider.controls.getView().review).not.toBeNull());
  await settle();
  expect(sent).toHaveLength(1);
  await f.approve();
  await waitFor(() => expect(sent).toHaveLength(2));
});
