import { describe, expect, it, vi } from 'vitest';

import { describeParameters, describeRefusedParameters, parseEditorCommandParameters } from './editorCommandParameters';
import { editorCommandAutomationMeta, type EditorCommandParamSpec, type EditorCommandSource } from './editorCommands';
import {
  editorCommandDescriptor,
  executePreparedEditorCommand,
  listAutomationEditorCommands,
  prepareEditorCommandExecution,
} from './editorCommandExecution';

function command(overrides: Partial<EditorCommandSource> = {}): EditorCommandSource {
  return {
    enabled: true,
    group: 'Layer',
    id: 'menu:Layer:1',
    run: vi.fn(),
    title: 'Duplicate Layer',
    ...overrides,
  };
}

describe('editor automation commands', () => {
  it('builds semantic metadata and distinguishes guarded effects', () => {
    expect(editorCommandAutomationMeta('Layer', 'Duplicate Layer')).toMatchObject({
      id: 'editor.layer.duplicate-layer',
      requiresConfirmation: false,
      requiresInput: false,
      sideEffect: 'reversible-edit',
    });
    expect(editorCommandAutomationMeta('File', 'Export As', { requiresInput: true })).toMatchObject({
      requiresConfirmation: true,
      requiresInput: true,
      sideEffect: 'external',
    });
    expect(editorCommandAutomationMeta('Edit', 'Download Automation Recipe Pack')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'external',
    });
    expect(editorCommandAutomationMeta('View', 'Copy Navigator View Summary')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'external',
    });
    expect(editorCommandAutomationMeta('Window', 'Copy Workspace Summary')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'external',
    });
    expect(editorCommandAutomationMeta('Edit', 'Clear Recent Colors')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'destructive',
    });
    expect(editorCommandAutomationMeta('Layer', 'Delete Layer')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'destructive',
    });
    expect(editorCommandAutomationMeta('Layer', 'Merge Down')).toMatchObject({
      requiresConfirmation: true,
      sideEffect: 'destructive',
    });
    // Labels that flip with editor state no longer get an id through a
    // Show/Hide -> Toggle rewrite; they declare one. An explicit id holds
    // across any rename, not only the flips the rewrite anticipated.
    for (const title of ['Show Rulers', 'Hide Rulers']) {
      expect(editorCommandAutomationMeta('View', title, { id: 'editor.view.toggle-rulers' }).id).toBe('editor.view.toggle-rulers');
    }
    for (const title of ['Enable Snap to Guides', 'Disable Snap to Guides']) {
      expect(editorCommandAutomationMeta('View', title, { id: 'editor.view.toggle-snap-to-guides' }).id).toBe('editor.view.toggle-snap-to-guides');
    }
    expect(editorCommandAutomationMeta('View', 'New Guide', { requiresInput: true })).toMatchObject({
      id: 'editor.view.new-guide',
      requiresInput: true,
      sideEffect: 'reversible-edit',
    });
    expect(editorCommandAutomationMeta('View', 'Use Essentials Workspace')).toMatchObject({
      id: 'editor.view.use-essentials-workspace',
      requiresConfirmation: false,
      requiresInput: false,
      sideEffect: 'view',
    });
    expect(editorCommandAutomationMeta('View', 'Use Pro Workspace')).toMatchObject({
      id: 'editor.view.use-pro-workspace',
      requiresConfirmation: false,
      requiresInput: false,
      sideEffect: 'view',
    });
    for (const title of ['Show Before/After Effects', 'Hide Before/After Effects']) {
      expect(editorCommandAutomationMeta('View', title, {
        id: 'editor.view.toggle-before-after-compare',
      })).toMatchObject({
        id: 'editor.view.toggle-before-after-compare',
        requiresConfirmation: false,
        requiresInput: false,
        sideEffect: 'view',
      });
    }
    expect(editorCommandAutomationMeta('Window', 'Open Scopes Panel in Pro Workspace', {
      id: 'editor.window.toggle-scopes-panel',
    })).toMatchObject({
      id: 'editor.window.toggle-scopes-panel',
      sideEffect: 'view',
    });
    for (const title of ['Undo', 'Undo Move Layer']) {
      expect(editorCommandAutomationMeta('Edit', title, { id: 'editor.edit.undo' }).id).toBe('editor.edit.undo');
    }
    for (const title of ['Redo', 'Redo Paint Stroke']) {
      expect(editorCommandAutomationMeta('Edit', title, { id: 'editor.edit.redo' }).id).toBe('editor.edit.redo');
    }
    expect(editorCommandAutomationMeta('Window', 'Collapse All Panels').id).toBe('editor.window.collapse-all-panels');
    expect(editorCommandAutomationMeta('Window', 'Expand All Panels').id).toBe('editor.window.expand-all-panels');
  });

  it('lists and filters current state without leaking run closures', () => {
    const sources = [
      command(),
      command({ enabled: false, disabledReason: 'Open a document first', group: 'View', id: 'menu:View:2', title: 'Fit on Screen' }),
    ];
    const catalog = listAutomationEditorCommands(sources, { query: 'duplicate layer' });

    expect(catalog.total).toBe(1);
    expect(catalog.commands[0]).toEqual(editorCommandDescriptor(sources[0]));
    expect(catalog.commands[0]).not.toHaveProperty('run');
    expect(listAutomationEditorCommands(sources, { includeDisabled: false }).commands).toHaveLength(1);
  });

  it('puts the best named command first, and finds the nearest when no command has every word', () => {
    const named = (group: string, title: string, keywords = '') => command({ automation: editorCommandAutomationMeta(group, title), group, keywords, title });
    const sources = [named('File', 'Try Sample', 'text demo'), named('Layer', 'Add Text Layer'), named('Layer', 'Rename Layer')];
    const found = (query: string) => listAutomationEditorCommands(sources, { query }).commands.map(({ title }) => title);

    expect(found('text')).toEqual(['Add Text Layer', 'Try Sample']);
    expect(found('layer properties')).toEqual(['Add Text Layer', 'Rename Layer']);
    expect(found('email')).toEqual([]);
  });

  it('blocks disabled, dialog, and confirmation-gated execution until explicitly allowed', () => {
    const dialog = command({
      automation: editorCommandAutomationMeta('File', 'Export As', { requiresInput: true }),
      group: 'File',
      title: 'Export As',
    });

    expect(prepareEditorCommandExecution([dialog], { id: 'editor.file.export-as' }).errors).toHaveLength(2);
    expect(prepareEditorCommandExecution([dialog], {
      allowUi: true,
      confirmed: true,
      id: 'editor.file.export-as',
    })).toMatchObject({ command: dialog, errors: [] });

    const unavailable = command({ enabled: false, disabledReason: 'Select a layer first' });
    expect(prepareEditorCommandExecution([unavailable], { id: editorCommandDescriptor(unavailable).id }).errors).toEqual(['Select a layer first']);

    // A program cannot open a menu, so the command the reason names comes with its id.
    const subject = command({ group: 'Select', title: 'Subject', automation: editorCommandAutomationMeta('Select', 'Subject') });
    const waiting = command({ enabled: false, disabledReason: 'Make a selection first, for example with Select ▸ Subject' });
    expect(prepareEditorCommandExecution([subject, waiting], { id: editorCommandDescriptor(waiting).id }).errors).toEqual([
      `${waiting.disabledReason!}. Select ▸ Subject is editor.select.subject.`]);
    // Finding it says so already: a careful program never runs a command that is off.
    expect(listAutomationEditorCommands([subject, waiting]).commands[1]!.disabledReason).toContain('editor.select.subject');
  });

  it('resolves a satisfied command without running it, and keeps every other gate', async () => {
    const run = vi.fn();
    const satisfied = command({ alreadySatisfied: true, disabledReason: 'Already at the top', enabled: false, run });
    const { id } = editorCommandDescriptor(satisfied);
    await expect(executePreparedEditorCommand(prepareEditorCommandExecution([satisfied], { id }))).resolves.toEqual({ awaited: false, result: undefined });
    expect(run).not.toHaveBeenCalled();
    // The flag steers execution only; the catalog a caller reads is unchanged.
    expect(editorCommandDescriptor(satisfied)).not.toHaveProperty('alreadySatisfied');

    const meta = (options: Parameters<typeof editorCommandAutomationMeta>[2]) => ({ automation: editorCommandAutomationMeta('Layer', 'Crop', options) });
    const destructive = { ...satisfied, ...meta({ sideEffect: 'destructive' }) };
    expect(prepareEditorCommandExecution([destructive], { id: 'editor.layer.crop' }).refusals).toEqual(['confirmation-required']);
    const dialog = { ...satisfied, ...meta({ requiresInput: true }) };
    expect(prepareEditorCommandExecution([dialog], { allowUi: true, confirmed: true, id: 'editor.layer.crop' }).refusals).toEqual(['command-disabled']);
    // A stale flag never suppresses a command that can run.
    await executePreparedEditorCommand(prepareEditorCommandExecution([{ ...satisfied, enabled: true }], { id }));
    expect(run).toHaveBeenCalledOnce();
  });

  it('awaits command completion and rejects explicit no-op receipts', async () => {
    let finish!: (value: unknown) => void;
    const deferred = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const prepared = prepareEditorCommandExecution([
      command({ automation: editorCommandAutomationMeta('Layer', 'Async'), id: 'async', run: () => deferred, title: 'Async' }),
    ], { id: 'editor.layer.async' });
    let settled = false;
    const execution = executePreparedEditorCommand(prepared).then((result) => {
      settled = true;
      return result;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ status: 'applied' });
    await expect(execution).resolves.toEqual({ awaited: true, result: { status: 'applied' } });

    const noOp = prepareEditorCommandExecution([
      command({ automation: editorCommandAutomationMeta('Layer', 'No Op'), id: 'no-op', run: () => Promise.resolve({ reason: 'Select a raster layer.', status: 'no-op' }), title: 'No Op' }),
    ], { id: 'editor.layer.no-op' });

    await expect(executePreparedEditorCommand(noOp)).rejects.toThrow('Select a raster layer.');

    const unchanged = prepareEditorCommandExecution([
      command({
        automation: editorCommandAutomationMeta('Image', 'Denoise'),
        group: 'Image',
        id: 'unchanged',
        run: () => Promise.resolve({
          documentRevisionAfter: 8,
          documentRevisionBefore: 8,
          sideEffect: 'document',
          status: 'applied',
        }),
        title: 'Denoise',
      }),
    ], { id: 'editor.image.denoise' });

    await expect(executePreparedEditorCommand(unchanged)).rejects.toThrow('Denoise did not change the editor.');
  });

  it('reports synchronous menu commands as invoked rather than awaited', async () => {
    const prepared = prepareEditorCommandExecution([
      command({
        automation: editorCommandAutomationMeta('View', 'Toggle Grid'),
        group: 'View',
        id: 'sync',
        run: () => ({ status: 'applied' }),
        title: 'Toggle Grid',
      }),
    ], { id: 'editor.view.toggle-grid' });

    await expect(executePreparedEditorCommand(prepared)).resolves.toEqual({
      awaited: false,
      result: { status: 'applied' },
    });
  });

  it('allows omitting optional parameters while still validating them strictly when supplied', () => {
    const specs: readonly EditorCommandParamSpec[] = [
      { kind: 'text', maxLength: 100, minLength: 1, multiline: false, name: 'text' },
      { integer: true, kind: 'number', max: 200, min: 6, name: 'size', optional: true },
    ];
    expect(parseEditorCommandParameters(specs, { text: 'Sale' })).toEqual({ ok: true, value: { text: 'Sale' } });
    expect(parseEditorCommandParameters(specs, { size: 48, text: 'Sale' })).toEqual({ ok: true, value: { size: 48, text: 'Sale' } });
    expect(parseEditorCommandParameters(specs, { size: 2, text: 'Sale' })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(parseEditorCommandParameters(specs, { size: undefined, text: 'Sale' })).toEqual({ ok: false, code: 'params-invalid' });
    expect(parseEditorCommandParameters(specs, { size: 48 })).toEqual({ ok: false, code: 'params-missing' });
    // A refusal names every value that is wrong, and only those: a program has nothing else to mend its call by.
    const refusal = describeRefusedParameters(specs, { colour: 'red', size: 2 });
    for (const named of ['colour', 'text', 'size']) expect(refusal).toContain(named);
    expect(describeRefusedParameters(specs, { size: 2, text: 'Sale' })).not.toContain('text');
    expect(describeParameters(specs)).not.toContain('true or false');
  });
});
