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
        label: '400x300 compositor snapshot',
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
        label: '256x128 canvas snapshot',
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
        label: '256x128 canvas snapshot',
      },
      error: 'Compositor unavailable',
      source: 'canvas',
    });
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
        label: '128x128 canvas snapshot',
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
    expect(run.imageContext?.label).toBe('128x128 compositor snapshot');
    expect(run.result).toMatchObject({
      imageContextIncluded: true,
      model: 'gpt-5-mini',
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
        label: '128x128 canvas snapshot',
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
