// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageCanvasPort, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
// Loaded with the file, not at the first press: its modules would otherwise load inside the test's own wait.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import './EngineDoor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { GeneralImageTaskHost } from './GeneralImageTaskHost';
import type { GeneralImageTaskCompletion } from './generalImageTaskCompletion';

const REPO_ROOT = process.cwd();
const SRC_ROOT = join(REPO_ROOT, 'src');

// The Ask set controller's source files. Moving code out of the controller adds the new file here, so a whole-photo
// approval cannot leave this scan's sight by changing file. Every `useAskSet*` source file in the folder,
// `useDeferredAskSet` and every file under `scope/` must be listed, with the `useRealUnmount` hook the controller's
// teardown runs through; a file with another name is listed by hand when code moves into it.
const ASK_SET_FOLDER = 'src/ui/automation/agentRun/creative/partner';
const ASK_SET_SOURCE_FILES = [
  'useAskSetController.ts', 'useAskSetScope.ts', 'useDeferredAskSet.tsx', 'scope/askScopeFacts.ts', 'scope/askSetScope.ts',
  'askSetTypes.ts', 'askSetTilePure.ts',
  'useAskSetSession.ts',
  'useAskSetFollowUps.ts',
  'useAskSetOwnWish.ts',
  'useAskSetInspection.ts',
  'useAskSetKeepUndo.ts',
  'useAskSetPreparation.ts',
  'useAskSetReviewLeave.ts',
  'useAskSetEngine.ts',
  'useAskSetTiles.ts',
  'host/useAskSetFixIngress.ts',
  '../../../../hooks/useRealUnmount.ts',
];

function askSetSourcePaths(): string[] {
  const unlisted = readdirSync(join(REPO_ROOT, ASK_SET_FOLDER), { recursive: true, encoding: 'utf8' })
    .filter(path => /^(?:(?:.*\/)?useAskSet\w*|useDeferredAskSet|scope\/[^/]+)\.tsx?$/.test(path) && !path.includes('.test.') && !ASK_SET_SOURCE_FILES.includes(path));
  expect(unlisted, 'set source files missing from ASK_SET_SOURCE_FILES').toEqual([]);
  return ASK_SET_SOURCE_FILES.map(file => posix.normalize(`${ASK_SET_FOLDER}/${file}`));
}

function collectProdTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (relative(SRC_ROOT, full) === 'test') continue;
      collectProdTsFiles(full, out);
    } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

// Read while the file loads, where no limit runs: on a busy machine the disk can take 20 s for all of src/.
const PRODUCTION_SOURCES = collectProdTsFiles(SRC_ROOT).map(file => ({ rel: relative(REPO_ROOT, file), text: readFileSync(file, 'utf8') }));

const PAIRING_URI = `http://127.0.0.1:48732/#${'b'.repeat(64)}`;
const SOURCE_RGBA = new Uint8Array([40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255, 130, 140, 150, 255]);
const EDITED_RGBA = new Uint8Array([140, 150, 160, 255, 170, 180, 190, 255, 200, 210, 220, 255, 230, 240, 250, 255]);
const SOURCE_PIXELS = encodeGeneralImagePixels(2, 2, SOURCE_RGBA)!;
const EDITED_PIXELS = encodeGeneralImagePixels(2, 2, EDITED_RGBA)!;

const WORKER_STATUS = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'host-whole-photo-worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: GENERAL_IMAGE_TEST_POLICY.routine.model,
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'fixed', maxCostMicrosPerCall: 1_500_000 },
};

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

describe('Whole-photo button wiring, grant retirement, and explicit-click boundary', () => {
  beforeEach(() => {
    if (typeof URL.createObjectURL !== 'function') {
      vi.stubGlobal('URL', Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:test-preview'),
        revokeObjectURL: vi.fn(),
      }));
    }
    const baseLayer = createRasterLayer({ id: 'base', name: 'Background', width: 2, height: 2 });
    useEditorStore.getState().setDocument(createDocument({
      id: 'doc-whole-photo',
      name: 'Photo',
      width: 2,
      height: 2,
      layers: [baseLayer],
      activeLayerId: 'base',
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('clicking the real whole-photo button inside the real GeneralImageTaskHost wrapper posts /v1/edit-scope/whole-photo for the current turn, runs the edit, and ordinary Keep retires the grant at the worker', async () => {
    const grantCalls: Array<{ taskId: string; turnId: number }> = [];
    const cancelCalls: string[] = [];
    const imageEditCalls: Array<{ taskId: string; intentEpoch: number }> = [];
    let turnStep = 0;

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/status') return jsonResponse(WORKER_STATUS);
      if (url.pathname === '/v1/delivery-gate/status') return jsonResponse({ code: 'not-found' }, 404);
      if (url.pathname === '/v1/turn') {
        const req = JSON.parse(String(init?.body)) as GeneralImageModelRequest;
        if (req.layerProgram?.mode === 'review') {
          return jsonResponse(generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: [],
            summary: 'Whole photo warmed cleanly.',
          }));
        }
        turnStep += 1;
        return jsonResponse(generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Warm the photo.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Warm the photo.', refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Warm the photo.',
        }));
      }
      if (url.pathname === '/v1/edit-scope/whole-photo') {
        const body = JSON.parse(String(init?.body)) as { version: string; taskId: string; turnId: number };
        grantCalls.push({ taskId: body.taskId, turnId: body.turnId });
        return jsonResponse({
          version: body.version,
          taskId: body.taskId,
          turnId: body.turnId,
          grantedBy: 'user-click',
          expiresAt: Date.now() + 60_000,
        });
      }
      if (url.pathname === '/v1/image-edit') {
        const body = JSON.parse(String(init?.body)) as { taskId: string; intentEpoch: number };
        imageEditCalls.push({ taskId: body.taskId, intentEpoch: body.intentEpoch });
        return jsonResponse({
          pixels: EDITED_PIXELS,
          summary: 'Warmed whole photo.',
          measurements: {},
          chargedMicros: 100_000,
          costStatus: 'upper-bound',
        });
      }
      if (url.pathname === '/v1/cancel') {
        const body = JSON.parse(String(init?.body)) as { taskId: string };
        cancelCalls.push(body.taskId);
        return jsonResponse({ cancelled: true });
      }
      throw new Error(`Unexpected fetch path: ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetcher);

    const publish = vi.fn(async ({ binding, form }: { binding: { documentId: string; revision: number; generation: number }; form: 'overlay' | 'replacement' }) => ({
      status: 'published' as const,
      historyEntryId: 'hist-1',
      layerId: 'layer-1',
      form,
      binding,
      sourceKey: 'src-2',
    }));
    const actions = {
      generalImage: {
        capture: vi.fn(async () => ({
          binding: { documentId: 'doc-whole-photo', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          asset: { id: 'source', name: 'Photo', role: 'source' as const, ...SOURCE_PIXELS },
        })),
        publish,
      },
    } as unknown as CanvasActions;

    const onComplete = vi.fn<(completion: GeneralImageTaskCompletion) => void>();
    render(
      <GeneralImageTaskHost
        initialGoal="Use the image model to warm the photo"
        revealAddress
        projectId={null}
        projects={[]}
        actions={actions}
        onClose={vi.fn()}
        onComplete={onComplete}
      />,
    );

    // Connect using the real pairing address input and Connect button.
    const addressInput = await screen.findByLabelText('Image Engine address', { selector: 'input' });
    fireEvent.change(addressInput, { target: { value: PAIRING_URI } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(fetcher.mock.calls.map(([u]) => String(u))).toContain('http://127.0.0.1:48732/v1/delivery-gate/status'));
    expect(screen.queryByRole('alert')).toBeNull();

    // Capture the current photo, enable image services, and start through the real UI.
    fireEvent.click(await screen.findByRole('button', { name: /Use Current Photo/i }));
    const allowImageToggle = await screen.findByRole('checkbox', { name: /image service/i });
    if (!(allowImageToggle as HTMLInputElement).checked) {
      fireEvent.click(allowImageToggle);
    }
    const startButton = await screen.findByRole('button', { name: /^(Start|Send)$/i });
    await waitFor(() => expect((startButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(startButton);

    // The unmasked image edit pauses with the visible whole-photo button; 0 grants and 0 image-edit calls so far.
    const wholePhotoButton = await screen.findByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption });
    expect(grantCalls).toHaveLength(0);
    expect(imageEditCalls).toHaveLength(0);
    expect(turnStep).toBe(1);

    // Click the REAL visible whole-photo button in the REAL GeneralImageTaskHost wrapper!
    await passSwapHold();
    fireEvent.click(wholePhotoButton);

    await waitFor(() => expect(grantCalls).toHaveLength(1));
    expect(grantCalls[0]).toEqual({ taskId: expect.any(String), turnId: 0 });
    await waitFor(() => expect(imageEditCalls).toHaveLength(1));
    expect(imageEditCalls[0]).toEqual({ taskId: grantCalls[0]!.taskId, intentEpoch: 0 });

    // Result arrives ready; clicking ordinary Keep retires the task & whole-photo grant at the worker.
    const keepButton = await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.keep });
    await passSwapHold();
    fireEvent.click(keepButton);

    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cancelCalls).toContain(grantCalls[0]!.taskId));

    // Keep Again after an Undo publishes the image already received: no request of any kind, so no new grant or charge.
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    const completion = onComplete.mock.calls[0]![0];
    if (completion.outcome !== 'kept' || !completion.keepAgain) throw new Error('Expected a Keep that can be repeated.');
    const sent = fetcher.mock.calls.length;
    await expect(completion.keepAgain.publish()).resolves.toMatchObject({ status: 'published' });
    expect(fetcher).toHaveBeenCalledTimes(sent);
    expect(publish).toHaveBeenCalledTimes(2);
    const [first, again] = publish.mock.calls.map(([request]) => request as Parameters<GeneralImageCanvasPort['publish']>[0]);
    expect(again).toEqual({ ...first, signal: expect.any(AbortSignal) });
    expect(again!.pixels).toBe(first!.pixels);
  });

  it('limits authorizeWholePhoto to explicit engine and Ask tile clicks and their exact transport paths', () => {
    const authorizeCallers: string[] = [];
    const routeCallers: string[] = [];
    const askApprovalCallers: string[] = [];

    for (const { rel, text } of PRODUCTION_SOURCES) {
      if (/\bauthorizeWholePhoto\s*(?:\?\.)?\(/.test(text)) {
        authorizeCallers.push(rel);
      }
      if (/\bauthorizeEngineWholePhoto\s*(?:\?\.)?\(/.test(text)) {
        askApprovalCallers.push(rel);
      }
      if (/['"]\/?(?:v1\/)?edit-scope\/whole-photo['"]/.test(text)) {
        routeCallers.push(rel);
      }
    }

    const askSetSources = askSetSourcePaths();
    expect(authorizeCallers.filter(rel => !askSetSources.includes(rel)).sort()).toEqual([
      'src/automationRuntime/generalImage/generalImageClickScope.ts',
      'src/automationRuntime/generalImage/generalImageFollowupController.ts',
      'src/lib/automation/generalImage/client.ts',
      'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx',
    ]);
    // The Ask set authorizes from exactly one of its source files, wherever a split of the controller puts it.
    expect(authorizeCallers.filter(rel => askSetSources.includes(rel))).toHaveLength(1);
    expect(routeCallers.sort()).toEqual([
      'src/lib/automation/generalImage/client.ts',
    ]);
    expect(askApprovalCallers).toEqual(['src/ui/automation/agentRun/creative/partner/AskSetRuntime.tsx']);

    // Verify GeneralImageTaskPanel.tsx invokes authorizeWholePhoto ONLY inside a button onClick handler, never in useEffect/restore/retry.
    const panelText = readFileSync(join(REPO_ROOT, 'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx'), 'utf8');
    const panelMatches = [...panelText.matchAll(/authorizeWholePhoto/g)];
    expect(panelMatches).toHaveLength(1);
    expect(panelText).toMatch(/onClick=\{\(\) => void state\.controller\?\.authorizeWholePhoto\?\.\(\)\}/);

    const ask = (file: string) => readFileSync(join(REPO_ROOT, 'src/ui/automation/agentRun/creative/partner', file), 'utf8');
    const askReview = ask('AskSetReviewSurface.tsx');
    expect(askReview).toMatch(/onClick=\{\(\) => onAuthorizeEngineWholePhoto\(tile\.id, wholePhotoQuestion\)\}/);
    expect([...askReview.matchAll(/\bonAuthorizeEngineWholePhoto\(/g)]).toHaveLength(1);
    const askRuntime = ask('AskSetRuntime.tsx');
    expect(askRuntime).toMatch(/onAuthorizeEngineWholePhoto=\{\(id, question\) => \{ void controller\.authorizeEngineWholePhoto\(id, question\); \}\}/);
    expect([...askRuntime.matchAll(/\bauthorizeEngineWholePhoto\(/g)]).toHaveLength(1);
    // Counted across every Ask set source file, so moving a line between them keeps the count and adding one anywhere breaks it.
    const askSet = askSetSources.map(rel => readFileSync(join(REPO_ROOT, rel), 'utf8'));
    const countInAskSet = (pattern: RegExp) => askSet.reduce((sum, text) => sum + [...text.matchAll(pattern)].length, 0);
    expect(askSet.some(text => text.includes("resumeEnginePhoto(tileId, { kind: 'whole-photo', question })"))).toBe(true);
    expect(countInAskSet(/\bresumeEnginePhoto\b/g)).toBe(3);
    expect(countInAskSet(/\.authorizeWholePhoto\?\.\(\)/g)).toBe(1);
  });

  it('source scan: user-click grants are created ONLY by the whole-photo click handler path and keep-local-program scopes ONLY by createGeneralImageLocalProgramKeepScope', () => {
    const stripCommentsAndTypeLines = (source: string): string =>
      source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .filter(line => !/^\s*\/\//.test(line) && !/\breadonly\s+grantedBy\s*:/.test(line) && !/\bReadonly<\{[^}]*grantedBy\s*:/.test(line))
        .join('\n');

    const userClickCreators: string[] = [];
    const localProgramCreators: string[] = [];

    for (const { rel, text } of PRODUCTION_SOURCES) {
      const code = stripCommentsAndTypeLines(text);
      if (/\bgrantedBy\s*:\s*['"]user-click['"]/.test(code)) {
        userClickCreators.push(rel);
      }
      if (/\bgrantedBy\s*:\s*['"]keep-local-program['"]/.test(code)) {
        localProgramCreators.push(rel);
      }
    }

    // 1) In all production code under src/, ONLY generalImageClickScope.ts creates a `grantedBy: 'user-click'` object,
    //    and ONLY once — strictly inside `async authorizeWholePhoto()`.
    expect(userClickCreators).toEqual([
      'src/automationRuntime/generalImage/generalImageClickScope.ts',
    ]);
    const controllerText = readFileSync(
      join(REPO_ROOT, 'src/automationRuntime/generalImage/generalImageClickScope.ts'),
      'utf8',
    );
    const controllerCode = stripCommentsAndTypeLines(controllerText);
    const userClickMatches = [...controllerCode.matchAll(/\bgrantedBy\s*:\s*['"]user-click['"]/g)];
    expect(userClickMatches).toHaveLength(1);

    const authorizeStart = controllerText.indexOf('async function authorizeWholePhoto()');
    const returnStart = controllerText.indexOf('  return {', authorizeStart);
    expect(authorizeStart).toBeGreaterThan(-1);
    expect(returnStart).toBeGreaterThan(authorizeStart);
    const authorizeBody = controllerText.slice(authorizeStart, returnStart);
    expect(authorizeBody).toMatch(/\bgrantedBy\s*:\s*['"]user-click['"]/);

    // Non-null assignment to wholePhotoFlag also occurs ONLY inside authorizeWholePhoto().
    const nonNullFlagAssignments = [...controllerCode.matchAll(/\bwholePhotoFlag\s*(?<![!=])=(?!=)[ \t]*(?!null\b)(?=\S)[^\n;]+/g)];
    expect(nonNullFlagAssignments).toHaveLength(1);
    expect(authorizeBody).toContain(nonNullFlagAssignments[0]![0]);

    // 2) In the local worker service, `grantedBy: 'user-click'` is created ONLY inside the dedicated
    //    `/v1/edit-scope/whole-photo` route handler (never in image-edit or variant routes).
    const serviceText = readFileSync(join(REPO_ROOT, 'scripts/generalImageWorker/service.ts'), 'utf8');
    const serviceCode = stripCommentsAndTypeLines(serviceText);
    const serviceRouteStart = serviceText.indexOf("if (path === '/v1/edit-scope/whole-photo')");
    expect(serviceRouteStart).toBeGreaterThan(-1);
    const serviceRouteEnd = serviceText.indexOf('\n      }\n', serviceRouteStart);
    expect(serviceRouteEnd).toBeGreaterThan(serviceRouteStart);
    const serviceRouteBody = serviceText.slice(serviceRouteStart, serviceRouteEnd);
    const allServiceUserClicks = [...serviceCode.matchAll(/\bgrantedBy\s*:\s*['"]user-click['"]/g)];
    const routeUserClicks = [...stripCommentsAndTypeLines(serviceRouteBody).matchAll(/\bgrantedBy\s*:\s*['"]user-click['"]/g)];
    expect(allServiceUserClicks.length).toBeGreaterThan(0);
    expect(allServiceUserClicks.length).toBe(routeUserClicks.length);

    // 3) In all production code under src/, `grantedBy: 'keep-local-program'` is created ONLY once —
    //    strictly inside `createGeneralImageLocalProgramKeepScope` in editScope.ts.
    expect(localProgramCreators).toEqual([
      'src/lib/automation/generalImage/editScope.ts',
    ]);
    const editScopeText = readFileSync(join(REPO_ROOT, 'src/lib/automation/generalImage/editScope.ts'), 'utf8');
    const editScopeCode = stripCommentsAndTypeLines(editScopeText);
    const localProgramMatches = [...editScopeCode.matchAll(/\bgrantedBy\s*:\s*['"]keep-local-program['"]/g)];
    expect(localProgramMatches).toHaveLength(1);
    const producerStart = editScopeText.indexOf('export function createGeneralImageLocalProgramKeepScope(');
    const verifierStart = editScopeText.indexOf('export function verifyGeneralImageLocalProgramKeepScope(', producerStart);
    expect(producerStart).toBeGreaterThan(-1);
    expect(verifierStart).toBeGreaterThan(producerStart);
    expect(editScopeText.slice(producerStart, verifierStart)).toMatch(/\bgrantedBy\s*:\s*['"]keep-local-program['"]/);
  });

  it('Stop and Discard retire the task and whole-photo grant at the worker via worker.cancel', async () => {
    const { createGeneralImageFollowupController, generalImageFollowups } = await import('@/automationRuntime/generalImage/generalImageFollowupController');
    const { createGeneralImageTaskController } = await import('@/automationRuntime/generalImage/generalImageTaskController');

    const runStopOrDiscard = async (action: 'stop' | 'discard') => {
      const cancelCalls: string[] = [];
      const grantCalls: Array<{ taskId: string; turnId: number }> = [];
      const worker = {
        status: vi.fn().mockResolvedValue(WORKER_STATUS),
        propose: vi.fn(async (req: GeneralImageModelRequest) => generalImageTestTurn(
          req,
          req.layerProgram?.mode === 'review'
            ? { kind: 'layer-program-review', findings: [], summary: 'Accepted.' }
            : {
                kind: 'layer-program-plan',
                intent: [{ id: 'int-1', say: 'Warm it.', layerId: 'l-1' }],
                queries: [],
                pre: [{
                  id: 'l-1',
                  kind: 'patch',
                  where: { part: 'whole-photo' },
                  source: { generative: { prompt: 'Warm it.', refs: [] } },
                  detail: 'none',
                }],
                reframe: null,
                post: [],
                summary: 'Warm it.',
              },
        )),
        experiment: vi.fn(),
        imageEdit: vi.fn().mockResolvedValue({
          pixels: EDITED_PIXELS, summary: 'Warmed.', measurements: {}, chargedMicros: 100_000, costStatus: 'upper-bound' as const,
        }),
        authorizeWholePhoto: vi.fn(async (req: { version: typeof GENERAL_IMAGE_PROTOCOL; taskId: string; turnId: number }) => {
          grantCalls.push({ taskId: req.taskId, turnId: req.turnId });
          return { version: req.version, taskId: req.taskId, turnId: req.turnId, grantedBy: 'user-click' as const, expiresAt: Date.now() + 60_000 };
        }),
        cancel: vi.fn(async (taskId: string) => { cancelCalls.push(taskId); }),
      };
      const canvas = { capture: vi.fn(), publish: vi.fn() };
      const controller = createGeneralImageFollowupController(
        () => createGeneralImageTaskController(worker, canvas, {
          createTaskId: () => `task-${action}`,
          createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
        }),
        canvas,
      );
      await controller.start({
        goal: 'Use the image model to warm it.',
        assets: [{ id: 'source', name: 'Photo', role: 'source', ...SOURCE_PIXELS }],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 500_000,
      });
      await controller.authorizeWholePhoto!();
      expect(grantCalls).toEqual([{ taskId: `task-${action}`, turnId: 0 }]);
      expect(cancelCalls).toEqual([]);
      if (action === 'stop') {
        controller.stop();
      } else {
        generalImageFollowups(controller)!.discard();
      }
      await waitFor(() => expect(cancelCalls).toEqual([`task-${action}`]));
      controller.dispose();
    };

    await runStopOrDiscard('stop');
    await runStopOrDiscard('discard');
  });
});
