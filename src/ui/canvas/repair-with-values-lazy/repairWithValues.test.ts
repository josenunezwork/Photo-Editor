import { beforeEach, describe, expect, it, vi } from 'vitest';

import { editorCommandAutomationMeta, type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { REPAIR_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/repair';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { HidePrivateRegion } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PrivateFind } from '@/ui/dialogs/findPrivateRegions';
import { menuRepairCommand } from '@/ui/layout/menuRepairCommand';

const found = vi.hoisted(() => ({ finds: [] as unknown[], faceUnavailable: false }));
const commit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient', () => ({ HidePrivateDetailsWorkerClient: class { dispose() { /* no worker here */ } } }));
vi.mock('@/ui/dialogs/findPrivateRegions', async (original) => ({ ...(await original<object>()), findPrivateRegions: async () => found }));
vi.mock('@/ui/dialogs/hidePrivateDetailsCommit', () => ({ commitHiddenDetailsToDocument: commit }));

const ID = 'editor.edit.hide-private-details';
const find = (kind: HidePrivateRegion['kind'], x: number, score: number): PrivateFind => ({ score, region: { id: `${kind}-${x}`, kind, status: 'suggested', rect: { x, y: 4, w: 10, h: 6 }, seed: 1 } });
const values = { style: 'solid', faces: true, plates: true, writing: true, unsure: false };

function runnerFor(id: string, run: (parameters?: unknown) => unknown) {
  const source: EditorCommandSource = {
    automation: editorCommandAutomationMeta('Edit', 'Repair…', { id, requiresInput: true }), enabled: true, group: 'Edit', id: 'repair', run, title: 'Repair…',
  };
  const executor = new AutomationMutationExecutor({
    assertDocumentTransitionIdle: vi.fn(), getEditorCommands: () => [source], publishReport: vi.fn(),
    getStatus: () => { const { id: of, revision } = useEditorStore.getState().document!; return { hasDocument: true, document: { id: of, name: 'Photo', width: 64, height: 48, dpi: 72, revision } } as AutomationEditorStatus; },
  } as unknown as ConstructorParameters<typeof AutomationMutationExecutor>[0]);
  return (parameters: object) => executor.runEditorCommand({ id, parameters } as Parameters<typeof executor.runEditorCommand>[0]);
}

const open = vi.fn();
const actions = { sampleMergedPixels: () => ({ width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4) }) } as unknown as CanvasActions;
const hide = (parameters: object) => runnerFor(ID, menuRepairCommand(actions, 'private', open))(parameters);

describe('commands that find and repair, with values', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(found, { finds: [], faceUnavailable: false });
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Photo'), resourceBridge: null });
    commit.mockImplementation(async () => {
      useEditorStore.setState(({ document }) => ({ document: { ...document!, revision: document!.revision + 1 } }));
      return true;
    });
  });

  it('hides for good what is surely private and names what may be', async () => {
    found.finds = [find('face', 1, 1.1), find('text', 20, 0.8), find('plate', 40, 1.4)];
    const { outcome, receipt } = await hide({ ...values, plates: false });
    expect(outcome).toBe('completed');
    expect(receipt).toMatchObject({
      status: 'applied', found: 3, hidden: [{ kind: 'face', x: 1, y: 4, width: 10, height: 6 }],
      stillVisible: [{ kind: 'writing', x: 20, why: 'unsure' }, { kind: 'plate', x: 40, why: 'not asked for' }],
    });
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ clearBelow: true, style: 'solid', regions: [expect.objectContaining({ kind: 'face', status: 'hidden' })] }));
    expect(open).not.toHaveBeenCalled();
  });

  it('answers unverified, and changes nothing, when it is sure of nothing', async () => {
    found.finds = [find('text', 20, 0.8)];
    const { outcome, receipt } = await hide(values);
    expect(outcome).toBe('unverified');
    expect(receipt).toMatchObject({ status: 'nothing-done', found: 1, stillVisible: [{ why: 'unsure' }] });
    expect(commit).not.toHaveBeenCalled();
  });

  it('refuses to hide the rest when faces were asked for and cannot be looked for', async () => {
    Object.assign(found, { finds: [find('plate', 1, 1.4)], faceUnavailable: true });
    await expect(hide(values)).rejects.toThrow('Nothing was hidden');
    expect(commit).not.toHaveBeenCalled();
  });

  it.each(Object.entries(REPAIR_COMMAND_VALUES))('%s refuses a value outside its limits before it runs', async (id, specs) => {
    const run = vi.fn();
    const good = Object.fromEntries(specs.map((spec) => [spec.name, spec.kind === 'enum' ? spec.options[0] : spec.kind === 'boolean' ? true : 0]));
    for (const spec of specs) await expect(runnerFor(id, run)({ ...good, [spec.name]: 101 })).rejects.toThrow(/params-(out-of-bounds|invalid)/);
    expect(run).not.toHaveBeenCalled();
  });

  it('defaults torn to 0 when older restore-old-photo callers omit it', async () => {
    const run = vi.fn(() => ({ status: 'nothing-done' }));
    const withoutTorn = { angle: true, dust: 100, lines: 100, stains: 100, contrast: 100, faded: 100, yellowing: 100, soft: 100, toning: 100, unsure: false };
    await runnerFor('editor.image.restore-old-photo', run)(withoutTorn);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ torn: 0 }));
  });
});
