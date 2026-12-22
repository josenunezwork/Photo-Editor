// @vitest-environment jsdom
/** Try Again with the shipped host, panel and controller: only the network, the photo capture and the first load are fakes. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { generalImageConnection } from './generalImageConnection';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const GOAL = 'Remove the sign';
const STATUS = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'try-again-worker', runtime: 'ready', provider: 'openai',
  model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'fixed', maxCostMicrosPerCall: 1_500_000 },
};
const PIXELS = encodeGeneralImagePixels(1, 1, new Uint8Array([40, 50, 60, 255]))!;
const paths: string[] = [];
/** What the engine is asked for beyond reading its status and the amount already spent, which any open card shows. */
const asked = () => paths.filter(path => !path.endsWith('/status') && path !== '/v1/spend/ledger');
const capture = vi.fn();
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 600)); });

beforeEach(() => {
  paths.length = 0;
  capture.mockReset().mockResolvedValue({ binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: 'source-1',
    asset: { id: 'source', name: 'Photo', role: 'source', ...PIXELS } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input), location.href);
    paths.push(pathname);
    return pathname === '/v1/status' ? new Response(JSON.stringify(STATUS), { headers: { 'Content-Type': 'application/json' } })
      : new Response('{"code":"not-found"}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  }));
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  vi.doMock('./GeneralImageTaskHost', () => { throw new Error('Failed to fetch dynamically imported module'); });
});
afterEach(async () => {
  cleanup();
  vi.doUnmock('./GeneralImageTaskHost');
  vi.restoreAllMocks();
  await generalImageConnection.disconnect();
  vi.unstubAllGlobals();
  generalImageSessionSetup.clear();
});

async function failOnce(sharePreviews: boolean) {
  // Without the failure this remembered setup sends the request as soon as the panel opens.
  generalImageSessionSetup.set({ pairingAddress: `http://127.0.0.1:48732/#${'c'.repeat(64)}`, sharePreviews, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  const view = render(<section data-creative-partner-host="true"><div data-ask-engine-receipt="true" /><textarea data-ask-composer="true" aria-label="Ask" />
    <GeneralImageTaskEntry initialGoal="" actions={{ generalImage: { capture } } as unknown as CanvasActions} projectId={null} projects={[]} expressRequest={{ id: 1, goal: GOAL }} /></section>);
  const retry = await screen.findByRole('button', { name: COPY.panelLoadRetry });
  await settle();
  expect(paths).toEqual([]);
  expect(capture).not.toHaveBeenCalled();
  vi.doUnmock('./GeneralImageTaskHost');
  return { ...view, retry };
}

async function readyCard(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector('[data-general-image-send-primary="ready"]:not(:disabled)')).not.toBeNull(), { timeout: 30_000 });
  await settle();
  return container.querySelector<HTMLElement>('[data-general-image-send-card]')!;
}

it('opens the request on its Send card, only reads from the engine, and captures and sends only on Send', async () => {
  const { container, retry } = await failOnce(false);
  fireEvent.click(retry);
  const card = await readyCard(container);
  expect(card.textContent).toContain(GOAL);
  expect(asked()).toEqual([]);
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(card.querySelector('[data-general-image-send-primary]')!);
  await waitFor(() => expect(paths).toContain('/v1/turn'), { timeout: 30_000 });
  expect(capture).toHaveBeenCalled();
});

it('sends nothing when the kept setup already shares previews', async () => {
  const { container, retry } = await failOnce(true);
  fireEvent.click(retry);
  await readyCard(container);
  // With this choice kept, any idle card reads the photo ahead for the object finder on this computer; that is not a request.
  expect(asked().filter(path => path !== '/v1/sam/prewarm')).toEqual([]);
});

it('keeps the words for Reconnect, contacting nothing, when the engine was lost meanwhile', async () => {
  const { retry } = await failOnce(true);
  vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'interrupted', worker: null, needsReconnect: true });
  fireEvent.click(retry);
  await settle();
  expect(paths).toEqual([]);
  expect(capture).not.toHaveBeenCalled();
  expect(screen.getByText(SETUP_COPY.requestQuote(GOAL))).toBeTruthy();
  expect(screen.queryByText(COPY.panelLoadFailed)).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText('Ask'));
});
