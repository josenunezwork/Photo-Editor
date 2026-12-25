// @vitest-environment jsdom
import { APP_SHORT_NAME } from '@/lib/brand';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { cleanup, render } from '@testing-library/react';
import { StrictMode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_RESULT_EVENT,
} from '@/lib/automation/recipe/bridge';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import {
  EditorCommandRegistryProvider,
  useEditorCommandRegistry,
  type EditorCommandSurfaceScope,
} from '@/ui/automation/shared/EditorCommandRegistry';

// Only the four values the bridge reads from React are faked. Everything else —
// the registry, the manifest, the command parser, the dispatch table — is the
// real module, so this exercises the DOM-event gateway end to end.
const canvasActions = { current: null as unknown };
const automationRuntime = { current: { actions: null, editor: {} } as unknown as AutomationRuntime };
const submitProjectBatch = { current: vi.fn() };

vi.mock('@/ui/canvas/CanvasActionsContext', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  useCanvasActions: () => canvasActions.current,
}));

vi.mock('@/automationRuntime/useAutomationRuntime', () => ({
  useAutomationRuntime: () => automationRuntime.current,
}));

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  useAutomationJobCoordinator: () => ({ submitProjectBatch: submitProjectBatch.current }),
}));

const { AUTOMATION_READINESS_ATTRIBUTE, AutomationBridge } = await import('./AutomationBridge');

function Registrar({ commands, surfaceScope }: { commands: readonly EditorCommandSource[]; surfaceScope: EditorCommandSurfaceScope }) {
  const registry = useEditorCommandRegistry();

  useLayoutEffect(() => {
    const registration = registry.registerCommands(commands, { surfaceScope });

    return () => registration.release();
  }, [commands, registry, surfaceScope]);

  return null;
}

function Harness({ commands, surfaceScope = 'editor' }: {
  commands?: readonly EditorCommandSource[];
  surfaceScope?: EditorCommandSurfaceScope;
}) {
  return (
    <EditorCommandRegistryProvider>
      <AutomationBridge />
      {commands ? <Registrar commands={commands} surfaceScope={surfaceScope} /> : null}
    </EditorCommandRegistryProvider>
  );
}

function installedApi() {
  const api = window.gimpshopAutomation;

  if (!api) {
    throw new Error('The automation bridge did not install.');
  }

  return api;
}

function manifestElement(): HTMLElement | null {
  return document.getElementById(AUTOMATION_MANIFEST_ELEMENT_ID);
}

function dispatchAutomationCommand(detail: { command: string; id: string; payload?: unknown }): {
  results: unknown[];
  settledSynchronously: boolean;
} {
  const results: unknown[] = [];
  const collect = (event: Event) => {
    if (event instanceof CustomEvent) {
      results.push(event.detail);
    }
  };

  window.addEventListener(AUTOMATION_RESULT_EVENT, collect);
  window.dispatchEvent(new CustomEvent(AUTOMATION_COMMAND_EVENT, { detail }));

  const settledSynchronously = results.length > 0;

  window.removeEventListener(AUTOMATION_RESULT_EVENT, collect);

  return { results, settledSynchronously };
}

function sampleCommand(id: string): EditorCommandSource {
  return { enabled: true, group: 'Layer', id, run: () => undefined, title: id };
}

beforeEach(() => {
  canvasActions.current = null;
  automationRuntime.current = { actions: null, editor: {} } as unknown as AutomationRuntime;
  submitProjectBatch.current = vi.fn();
});

afterEach(() => {
  cleanup();
  delete window.gimpshopAutomation;
  document.documentElement.removeAttribute(AUTOMATION_READY_ATTRIBUTE);
  document.documentElement.removeAttribute(AUTOMATION_READINESS_ATTRIBUTE);
  manifestElement()?.remove();
});

describe('AutomationBridge installation', () => {
  it('installs the global, the manifest element, and the ready attribute on mount', () => {
    render(<Harness />);

    expect(typeof installedApi().getStatus).toBe('function');
    expect(document.documentElement.getAttribute(AUTOMATION_READY_ATTRIBUTE)).toBe('ready');
    expect(manifestElement()).toBeInstanceOf(HTMLScriptElement);
    expect(manifestElement()?.getAttribute('type')).toBe('application/json');
  });

  it('keeps one stable API object across dependency changes', () => {
    const { rerender } = render(<Harness />);
    const first = installedApi();

    // Every one of the bridge's four dependencies changes identity.
    canvasActions.current = { snapshotComposite: vi.fn() };
    automationRuntime.current = { actions: canvasActions.current, editor: {} } as unknown as AutomationRuntime;
    submitProjectBatch.current = vi.fn();
    rerender(<Harness />);

    expect(installedApi()).toBe(first);
  });

  it('never tears down the manifest element or the ready attribute across re-renders', () => {
    const { rerender } = render(<Harness />);
    const element = manifestElement();
    const removeAttribute = vi.spyOn(document.documentElement, 'removeAttribute');
    const removeChild = vi.spyOn(document.head, 'removeChild');

    for (const actions of [{ snapshotComposite: vi.fn() }, { snapshotComposite: vi.fn() }, null]) {
      canvasActions.current = actions;
      automationRuntime.current = { actions, editor: {} } as unknown as AutomationRuntime;
      rerender(<Harness />);
    }

    expect(removeAttribute).not.toHaveBeenCalled();
    expect(removeChild).not.toHaveBeenCalled();
    expect(manifestElement()).toBe(element);
    expect(document.documentElement.getAttribute(AUTOMATION_READY_ATTRIBUTE)).toBe('ready');

    removeAttribute.mockRestore();
    removeChild.mockRestore();
  });

  it('survives the StrictMode setup → cleanup → setup remount the dev build performs', () => {
    render(<StrictMode><Harness commands={[sampleCommand('layer:new')]} /></StrictMode>);

    expect(document.documentElement.getAttribute(AUTOMATION_READY_ATTRIBUTE)).toBe('ready');
    expect(manifestElement()).toBeInstanceOf(HTMLScriptElement);
    expect(document.head.querySelectorAll('#' + AUTOMATION_MANIFEST_ELEMENT_ID)).toHaveLength(1);
    expect(installedApi().listEditorCommands().catalogState).toBe('populated');
    expect(dispatchAutomationCommand({ command: 'get-status', id: 'strict-1' }).results).toHaveLength(1);
  });

  it('removes every installed artefact on unmount', () => {
    const { unmount } = render(<Harness />);

    unmount();

    expect(window.gimpshopAutomation).toBeUndefined();
    expect(document.documentElement.hasAttribute(AUTOMATION_READY_ATTRIBUTE)).toBe(false);
    expect(document.documentElement.hasAttribute(AUTOMATION_READINESS_ATTRIBUTE)).toBe(false);
    expect(manifestElement()).toBeNull();
  });

  it('stops serving DOM commands once unmounted', () => {
    const { unmount } = render(<Harness />);

    unmount();

    expect(dispatchAutomationCommand({ command: 'get-status', id: 'after-unmount' }).results).toEqual([]);
  });

  it('reports a detached facade rather than reaching a torn-down implementation', () => {
    const { unmount } = render(<Harness />);
    const api = installedApi();

    unmount();

    expect(api.readiness).toEqual({
      canvasActions: 'pending',
      commandCatalog: 'unpopulated',
      state: 'detached',
      surfaceScope: null,
    });
    expect(() => api.getStatus()).toThrow(`The ${APP_SHORT_NAME} automation bridge is not installed.`);
  });
});

describe('AutomationBridge readiness', () => {
  it('reports awaiting-canvas-actions until the canvas registers, then ready', () => {
    const { rerender } = render(<Harness />);

    expect(installedApi().readiness.canvasActions).toBe('pending');
    expect(installedApi().readiness.state).toBe('awaiting-canvas-actions');
    expect(document.documentElement.getAttribute(AUTOMATION_READINESS_ATTRIBUTE)).toBe('awaiting-canvas-actions');

    canvasActions.current = { snapshotComposite: vi.fn() };
    automationRuntime.current = { actions: canvasActions.current, editor: {} } as unknown as AutomationRuntime;
    rerender(<Harness />);

    expect(installedApi().readiness.canvasActions).toBe('ready');
    expect(installedApi().readiness.state).toBe('ready');
    expect(document.documentElement.getAttribute(AUTOMATION_READINESS_ATTRIBUTE)).toBe('ready');
  });

  it('tracks the catalog without re-rendering the bridge', () => {
    const commands = [sampleCommand('layer:new')];
    const { rerender } = render(<Harness />);

    expect(installedApi().readiness.commandCatalog).toBe('unpopulated');
    expect(installedApi().readiness.surfaceScope).toBeNull();

    rerender(<Harness commands={commands} surfaceScope="project-hub" />);

    expect(installedApi().readiness.commandCatalog).toBe('populated');
    expect(installedApi().readiness.surfaceScope).toBe('project-hub');
  });
});

describe('AutomationBridge command catalog', () => {
  it('marks an unpopulated catalog apart from an empty one', () => {
    const { rerender } = render(<Harness />);
    const empty = installedApi().listEditorCommands();

    expect(empty.catalogState).toBe('unpopulated');
    expect(empty.surfaceScope).toBeNull();
    expect(empty.commands).toEqual([]);
    expect(empty.total).toBe(0);

    rerender(<Harness commands={[]} />);

    const registeredEmpty = installedApi().listEditorCommands();

    expect(registeredEmpty.catalogState).toBe('populated');
    expect(registeredEmpty.surfaceScope).toBe('editor');
    expect(registeredEmpty.commands).toEqual([]);
  });

  it('keeps every pre-existing catalog field and names the active surface scope', () => {
    render(<Harness commands={[sampleCommand('layer:new'), sampleCommand('layer:duplicate')]} surfaceScope="project-hub" />);

    const catalog = installedApi().listEditorCommands();

    expect(catalog.total).toBe(2);
    expect(catalog.returned).toBe(2);
    expect(catalog.groups).toEqual(['Layer']);
    expect(catalog.commands.map((command) => command.title)).toEqual(['layer:new', 'layer:duplicate']);
    expect(catalog.catalogState).toBe('populated');
    expect(catalog.surfaceScope).toBe('project-hub');
  });
});

describe('AutomationBridge DOM-event gateway', () => {
  it('serves a synchronous bridge-handler command in the dispatching task', () => {
    render(<Harness />);

    const { results, settledSynchronously } = dispatchAutomationCommand({ command: 'get-status', id: 'status-1' });

    expect(settledSynchronously).toBe(true);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'status-1', ok: true });
  });

  it('runs a detached method through both the window API and DOM gateway without an editor document', async () => {
    render(<Harness />);
    const pixels = localMethodPixels();
    const request = { methodJson: JSON.stringify(await localMethodFixture()), source: {
      width: pixels.width, height: pixels.height, rgbaBase64: btoa(Array.from(pixels.rgba, byte => String.fromCharCode(byte)).join('')),
      identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const,
    } };
    const direct = await installedApi().runLocalMethod(request);
    const eventResult = await new Promise<unknown>(resolve => {
      const collect = (event: Event) => {
        const detail = (event as CustomEvent).detail;
        if (detail.id !== 'local-method-1') return;
        window.removeEventListener(AUTOMATION_RESULT_EVENT, collect); resolve(detail);
      };
      window.addEventListener(AUTOMATION_RESULT_EVENT, collect);
      window.dispatchEvent(new CustomEvent(AUTOMATION_COMMAND_EVENT, { detail: { command: 'run-local-method', id: 'local-method-1', payload: request } }));
    });
    expect(direct.status).toBe('checks-passed');
    expect(eventResult).toEqual({ id: 'local-method-1', ok: true, result: direct });
    expect(canvasActions.current).toBeNull();
    expect(submitProjectBatch.current).not.toHaveBeenCalled();
  });

  it('compiles and runs a detached role-bound LayerProgram at zero tokens without an editor document', async () => {
    render(<Harness />);
    const pixels = localMethodPixels();
    const request = {
      methodJson: JSON.stringify(await localMethodFixture()),
      tier: 'browser-only' as const,
      source: {
        width: pixels.width,
        height: pixels.height,
        rgbaBase64: btoa(Array.from(pixels.rgba, byte => String.fromCharCode(byte)).join('')),
        identity: 'layer-prog-photo',
        revision: '1',
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb' as const,
      },
    };
    const compiled = await installedApi().compileLayerProgram(request);
    expect(compiled.tokensUsed).toBe(0);
    expect(compiled.providerCalls).toBe(0);
    expect(compiled.program.reframe?.kind).toBe('frame');

    const ran = await installedApi().runLayerProgram({ ...request, target: 'native-keep' });
    expect(ran.tokensUsed).toBe(0);
    expect(ran.providerCalls).toBe(0);
    expect(ran.spendMicros).toBe(0);
    expect(ran.output?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(ran.verdict.state).toBe('clean');
    expect(canvasActions.current).toBeNull();
    expect(submitProjectBatch.current).not.toHaveBeenCalled();
  });

  it('routes list-editor-commands through the same catalog the window API serves', () => {
    render(<Harness commands={[sampleCommand('layer:new')]} surfaceScope="editor" />);

    const { results } = dispatchAutomationCommand({ command: 'list-editor-commands', id: 'list-1', payload: {} });

    expect(results[0]).toMatchObject({
      id: 'list-1',
      ok: true,
      result: { catalogState: 'populated', surfaceScope: 'editor', total: 1 },
    });
  });

  it('fails closed on a command the manifest does not declare', () => {
    render(<Harness />);

    const { results } = dispatchAutomationCommand({ command: 'definitely-not-a-command', id: 'bogus-1' });

    expect(results[0]).toMatchObject({ id: 'bogus-1', ok: false });
  });

  it('ignores an event whose detail is not an automation command', () => {
    render(<Harness />);

    expect(dispatchAutomationCommand({ command: 'get-status' } as unknown as { command: string; id: string }).results).toEqual([]);
  });

  it('serves DOM commands from the rebuilt implementation after a dependency change', () => {
    const { rerender } = render(<Harness />);

    canvasActions.current = { snapshotComposite: vi.fn() };
    automationRuntime.current = { actions: canvasActions.current, editor: {} } as unknown as AutomationRuntime;
    rerender(<Harness commands={[sampleCommand('layer:new')]} />);

    const { results } = dispatchAutomationCommand({ command: 'list-editor-commands', id: 'list-2', payload: {} });

    expect(results[0]).toMatchObject({ id: 'list-2', ok: true, result: { catalogState: 'populated', total: 1 } });
  });
});

describe('AutomationBridge custom recipe storage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('reports a refused recipe write instead of ok', () => {
    render(<Harness />);
    const api = installedApi();
    const json = JSON.stringify({ ...BUILT_IN_AUTOMATION_RECIPES[0], id: 'client-square', name: 'Client Square' });
    const saved = api.importRecipeJson(json);
    expect(saved).toMatchObject({ ok: true });
    const id = saved.ok ? saved.recipe.id : '';
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    expect(api.importRecipeJson(JSON.stringify({ ...BUILT_IN_AUTOMATION_RECIPES[0], id: 'client-wide', name: 'Client Wide' })))
      .toEqual({ errors: [expect.stringContaining('Couldn’t save “Client Wide”')], ok: false });
    expect(api.deleteCustomRecipe(id)).toEqual({ deleted: false, ok: false });
  });
});
