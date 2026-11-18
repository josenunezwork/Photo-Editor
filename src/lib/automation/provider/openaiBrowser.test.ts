import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  dispatchOpenAiAutomationBrowserRunEvent,
  isOpenAiAutomationBrowserRunEventDetail,
  resolveOpenAiAutomationImageContext,
  runOpenAiAutomationBrowserEdit,
  runOpenAiAutomationBrowserMockEdit,
  runOpenAiAutomationBrowserMockSmoke,
  type OpenAiAutomationBrowserRunEventDetail,
} from './openaiBrowser';

describe('OpenAI browser automation runner', () => {
  it('fails closed before snapshot, status, tool execution, or fetch-like work on the legacy live entrypoint', async () => {
    const captureCanvasSnapshot = vi.fn();
    const getStatus = vi.fn();
    const executeToolCall = vi.fn();
    const snapshotComposite = vi.fn();

    await expect(runOpenAiAutomationBrowserEdit({
      captureCanvasSnapshot,
      executeToolCall,
      getStatus,
      instruction: 'Do not run.',
      snapshotComposite,
    })).rejects.toThrow('Browser OpenAI provider is disabled');

    expect(captureCanvasSnapshot).not.toHaveBeenCalled();
    expect(getStatus).not.toHaveBeenCalled();
    expect(executeToolCall).not.toHaveBeenCalled();
    expect(snapshotComposite).not.toHaveBeenCalled();
  });

  it('prefers compositor snapshots for image context', async () => {
    const snapshotComposite = vi.fn(async () => ({
      dataUrl: 'data:image/png;base64,compositor',
      height: 300,
      width: 400,
    }));

    const resolution = await resolveOpenAiAutomationImageContext({
      captureCanvasSnapshot: () => {
        throw new Error('Canvas fallback should not run.');
      },
      hasDocument: true,
      snapshotComposite,
    });

    expect(snapshotComposite).toHaveBeenCalledWith({ maxEdge: 768 });
    expect(resolution).toEqual({
      context: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,compositor',
        label: '400 × 300 compositor snapshot',
      },
      error: null,
      source: 'compositor',
    });
  });

  it('adds 6 by 6 grid metadata to compositor snapshots when annotation is available', async () => {
    const resolution = await resolveOpenAiAutomationImageContext({
      annotateImageContext: async (context) => ({
        ...context,
        imageUrl: 'data:image/png;base64,grid',
        visionGrid: {
          cells: [],
          columns: 6,
          coordinateSystem: 'normalized-planning-image-v1',
          height: 300,
          rows: 6,
          width: 400,
        },
      }),
      hasDocument: true,
      snapshotComposite: async () => ({
        dataUrl: 'data:image/png;base64,compositor',
        height: 300,
        width: 400,
      }),
    });

    expect(resolution.context).toMatchObject({
      imageUrl: 'data:image/png;base64,grid',
      visionGrid: { columns: 6, coordinateSystem: 'normalized-planning-image-v1', rows: 6 },
    });
    expect(resolution.source).toBe('compositor');
  });

  it('keeps the unannotated compositor snapshot when grid annotation fails', async () => {
    const resolution = await resolveOpenAiAutomationImageContext({
      annotateImageContext: async () => {
        throw new Error('Annotation unavailable');
      },
      hasDocument: true,
      snapshotComposite: async () => ({
        dataUrl: 'data:image/png;base64,compositor',
        height: 300,
        width: 400,
      }),
    });

    expect(resolution.context).toMatchObject({ imageUrl: 'data:image/png;base64,compositor' });
    expect(resolution.context?.visionGrid).toBeUndefined();
    expect(resolution.source).toBe('compositor');
  });

  it('falls back to DOM canvas capture when compositor snapshots fail', async () => {
    const resolution = await resolveOpenAiAutomationImageContext({
      captureCanvasSnapshot: () => ({
        detail: 'low',
        imageUrl: 'data:image/png;base64,canvas',
        label: '256 × 128 canvas snapshot',
      }),
      hasDocument: true,
      snapshotComposite: async () => {
        throw new Error('Compositor unavailable');
      },
    });

    expect(resolution).toEqual({
      context: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,canvas',
        label: '256 × 128 canvas snapshot',
      },
      error: 'Compositor unavailable',
      source: 'canvas',
    });
  });

  it.each(['smoke', 'edit'] as const)('waits for cold document preparation and propagates failure in mock %s', async (kind) => {
    const run = kind === 'smoke' ? runOpenAiAutomationBrowserMockSmoke : runOpenAiAutomationBrowserMockEdit;
    const snapshotComposite = vi.fn(async () => ({ dataUrl: 'data:image/png;base64,source', width: 8, height: 8 }));
    const getStatus = vi.fn(() => ({ hasDocument: true }));
    const executeToolCall = vi.fn(async (call: Parameters<NonNullable<Parameters<typeof runOpenAiAutomationBrowserMockEdit>[0]['executeToolCall']>>[0]) => ({
      agentCommand: call.agentCommand, ok: call.validation.ok, validation: call.validation,
    }));
    let release!: () => void;
    const createDocument = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const options = { instruction: 'Remove haze.', hasDocument: false, snapshotComposite, getStatus, executeToolCall, createDocument };
    const pending = run(options);
    expect(createDocument).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(snapshotComposite).not.toHaveBeenCalled();
    expect(getStatus).not.toHaveBeenCalled();
    expect(executeToolCall).not.toHaveBeenCalled();
    release();
    await pending;
    expect(snapshotComposite).toHaveBeenCalled();
    expect(executeToolCall).toHaveBeenCalled();
    snapshotComposite.mockClear(); getStatus.mockClear(); executeToolCall.mockClear();
    await expect(run({ ...options, createDocument: async () => { throw new Error('renderer fetch failed'); } })).rejects.toThrow('renderer fetch failed');
    expect(snapshotComposite).not.toHaveBeenCalled();
    expect(getStatus).not.toHaveBeenCalled();
    expect(executeToolCall).not.toHaveBeenCalled();
  });

  it('runs the browser mock smoke through the same OpenAI tool-call loop', async () => {
    let hasDocument = false;
    const createDocument = vi.fn(() => {
      hasDocument = true;
    });
    const executedCommands: string[] = [];
    const run = await runOpenAiAutomationBrowserMockSmoke({
      captureCanvasSnapshot: () => ({
        detail: 'low',
        imageUrl: 'data:image/png;base64,canvas',
        label: '128 × 128 canvas snapshot',
      }),
      createDocument,
      executeToolCall: async (toolCall) => {
        executedCommands.push(toolCall.agentCommandJson);

        return {
          agentCommand: toolCall.agentCommand,
          ok: toolCall.validation.ok,
          validation: toolCall.validation,
        };
      },
      getStatus: () => ({
        document: hasDocument ? { height: 128, name: 'OpenAI mock smoke', width: 128 } : null,
        hasDocument,
      }),
      hasDocument: () => hasDocument,
      snapshotComposite: async () => hasDocument
        ? { dataUrl: 'data:image/png;base64,compositor', height: 128, width: 128 }
        : null,
    });

    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(run.imageContextSource).toBe('compositor');
    expect(run.imageContext?.label).toBe('128 × 128 compositor snapshot');
    expect(run.result).toMatchObject({
      imageContextIncluded: true,
      model: 'gpt-6.2-sol',
      responseIds: ['resp_mock_openai_smoke_1', 'resp_mock_openai_smoke_2'],
      rounds: 2,
      toolCallCount: 1,
    });
    expect(executedCommands[0]).toContain('"apply-photo-action"');
    expect(executedCommands[0]).toContain('"denoise"');
  });

  it('fails closed when mock execution is not given a session-safe tool executor', async () => {
    const snapshotComposite = vi.fn();
    const getStatus = vi.fn();
    await expect(runOpenAiAutomationBrowserMockSmoke({
      getStatus,
      snapshotComposite,
    })).rejects.toThrow('requires a session-safe executeToolCall');
    expect(snapshotComposite).not.toHaveBeenCalled();
    expect(getStatus).not.toHaveBeenCalled();
  });

  it('runs arbitrary instructions through the browser mock edit path', async () => {
    let hasDocument = false;
    const createDocument = vi.fn(() => {
      hasDocument = true;
    });
    const executedCommands: string[] = [];
    const run = await runOpenAiAutomationBrowserMockEdit({
      createDocument,
      executeToolCall: async (toolCall) => {
        executedCommands.push(toolCall.agentCommandJson);

        return {
          agentCommand: toolCall.agentCommand,
          ok: toolCall.validation.ok,
          validation: toolCall.validation,
        };
      },
      getStatus: () => ({
        document: hasDocument ? { height: 256, name: 'Mock edit source', width: 256 } : null,
        hasDocument,
      }),
      hasDocument: () => hasDocument,
      instruction: 'Remove haze from this foggy product photo.',
      model: 'gpt-browser-test',
      snapshotComposite: async () => hasDocument
        ? { dataUrl: 'data:image/png;base64,compositor', height: 256, width: 256 }
        : null,
    });

    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(run.imageContextSource).toBe('compositor');
    expect(run.result).toMatchObject({
      imageContextIncluded: true,
      model: 'gpt-browser-test',
      responseIds: ['resp_mock_openai_smoke_1', 'resp_mock_openai_smoke_2'],
      rounds: 2,
      toolCallCount: 1,
    });
    expect(run.result.outputText).toContain('Applied dehaze');
    expect(executedCommands[0]).toContain('"apply-photo-action"');
    expect(executedCommands[0]).toContain('"dehaze"');
  });

  it('dispatches a typed browser run event for visible panel evidence', () => {
    const detail: OpenAiAutomationBrowserRunEventDetail = {
      imageContext: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,canvas',
        label: '128 × 128 canvas snapshot',
      },
      imageContextError: null,
      imageContextSource: 'canvas',
      instruction: 'Denoise the active image.',
      model: 'gpt-browser-test',
      result: {
        executions: [],
        imageContextIncluded: true,
        model: 'gpt-browser-test',
        outputText: 'Done.',
        responseIds: ['resp_test'],
        rounds: 1,
        toolCallCount: 0,
      },
      source: 'mock',
      sourceImageName: 'source.png',
    };
    const events: Event[] = [];
    const windowRef = {
      dispatchEvent: (event: Event) => {
        events.push(event);
        return true;
      },
    } as Window;

    dispatchOpenAiAutomationBrowserRunEvent(detail, windowRef);

    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(CustomEvent);
    expect((events[0] as CustomEvent).type).toBe(OPENAI_AUTOMATION_BROWSER_RUN_EVENT);
    expect(isOpenAiAutomationBrowserRunEventDetail((events[0] as CustomEvent).detail)).toBe(true);
    expect(isOpenAiAutomationBrowserRunEventDetail({ ...detail, source: 'other' })).toBe(false);
    expect(isOpenAiAutomationBrowserRunEventDetail({ ...detail, sourceImageName: 42 })).toBe(false);
  });
});

describe('the provider seat stays behind its first-use boundary', () => {
  // north-star §11.38 eviction C. These four modules plus `openaiBrowserApiResult`
  // moved out of the install-precached `assets/automationMutationExecutor-*.js`
  // chunk into `agent-provider-lazy/` on 2026-09-05. The byte fences cannot see
  // that undone: one re-added static `import` in either precached consumer puts
  // the whole seat back into every install while every number stays green, and
  // `evaluatePrecacheStaticImportBoundary` only fires once a build has emitted
  // the regression. This reads the two consumers' TEXT, which is the cheap arm.
  const PRECACHED_CONSUMERS = [
    'src/ui/panels/AutomationPanel.tsx',
    'src/automationRuntime/AutomationBridge.tsx',
  ];
  const SEAT_MODULES = [
    'responsesProtocol',
    'openaiSmoke',
    'openaiBrowser',
    'openaiBrowserApiResult',
    'visionGrid',
  ];

  it('is reached from the precached consumers only through await import()', () => {
    for (const consumer of PRECACHED_CONSUMERS) {
      const source = readFileSync(resolve(process.cwd(), consumer), 'utf8');
      for (const seat of SEAT_MODULES) {
        const specifier = `@/lib/automation/provider/${seat}`;
        // A value `import … from` is the regression. `import type` is erased by
        // the build and is deliberately still allowed — AutomationPanel keeps
        // one, for `OpenAiAutomationBrowserRunEventDetail`.
        const staticValueImport = new RegExp(
          String.raw`^\s*import\s+(?!type\s)[^;]*?from\s+'${specifier}';`,
          'm',
        );
        expect(`${consumer} -> ${seat}: ${String(staticValueImport.test(source))}`)
          .toBe(`${consumer} -> ${seat}: false`);
      }
    }
  });

  it('keeps the panel’s synchronous surface on always-precached modules', () => {
    // The two things the panel cannot await: the model name it renders into
    // `data-automation-openai-model` during an ordinary render, and the guard
    // its `window` listener runs before bumping the gesture token. Both must
    // come from a precached home, or the eviction breaks a synchronous path.
    const panel = readFileSync(resolve(process.cwd(), 'src/ui/panels/AutomationPanel.tsx'), 'utf8');
    expect(panel).toContain(
      "import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';",
    );
    expect(panel).toMatch(/isOpenAiAutomationBrowserRunEventDetail,[\s\S]{0,400}?from '@\/lib\/automation\/recipe\/bridge';/);
  });

  it('leaves the offline mock harness working once the seat has been fetched', async () => {
    // The honest cost of the eviction is a COLD first use with no network. After
    // one fetch the module is resolved and the harness must behave exactly as it
    // did when it was install-precached: a real mutation through the injected
    // executor, with no fetcher supplied at all — the mock responder is the
    // module's own, so nothing here can reach a network.
    const executeToolCall = vi.fn(async () => undefined);
    const { runOpenAiAutomationBrowserMockEdit: fetched } =
      await import('@/lib/automation/provider/openaiBrowser');
    // Same module object, so a second use costs nothing and cannot re-fetch.
    expect(fetched).toBe(runOpenAiAutomationBrowserMockEdit);

    const run = await fetched({
      createDocument: () => undefined,
      executeToolCall,
      getStatus: () => ({ ready: true }),
      hasDocument: () => true,
      instruction: 'Denoise the photo.',
      windowRef: undefined,
    });

    expect(run.result.rounds).toBeGreaterThan(0);
    expect(executeToolCall).toHaveBeenCalled();
  });
});
