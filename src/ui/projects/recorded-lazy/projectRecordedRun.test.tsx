// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectRoleMethods } from '@/ui/projects/project-methods-lazy/ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

import { PROJECT_RUN_AUTOMATION_COPY as COPY } from './projectRunAutomationCopy';

// Only the browser download is replaced; the recorded runner is the real one.
const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/encode', async (original) => ({ ...await original<typeof import('@/lib/export/encode')>(), downloadBlob: download }));

/** Light grey backdrop and a product square; `noise` makes a photo with no product to find. */
function shot(size: number, noise = false) {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    rgba.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  if (noise) for (let i = 0; i < rgba.length; i += 4) rgba.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
  return { width: size, height: size, rgba };
}
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const caption: RecordedStepV1 = {
  id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
  binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
};
const auto = (name: string, steps: readonly RecordedStepV1[], id: string): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });

const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(64), b: shot(48), c: shot(64, true), d: shot(48, true) };
const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: Object.keys(pixels).map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;
const readSource = ((_project: unknown, id: string) => Promise.resolve(pixels[id]!)) as never;
const store = (rows: readonly unknown[]) => localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows));

beforeEach(() => download.mockReset());
afterEach(() => { cleanup(); localStorage.clear(); });

describe('Run Automation… on a whole project, real recorded runner', () => {
  it('an automation the runner always holds is refused up front, with the reason and Open in editor, and no run', async () => {
    store([sampleRecordedAutomationJson()]);
    const onOpenInEditor = vi.fn();
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Bright product with sale text" recipeAutomationId="automation-1"
      readSource={readSource} onOpenInEditor={onOpenInEditor} />);
    expect(await screen.findByText(COPY.refused['needs-the-editor'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.recipeRun })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.openInEditor }));
    expect(onOpenInEditor.mock.calls[0]![0]).toBe('a');
  });

  it('runs a renderable automation, groups held photos by reason once, and exports a ready photo', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    expect(await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 })).toBeTruthy();
    // Two photos held for one reason: the sentence shows once, with its count and the photos inside.
    const sentence = RECORDED_HOLD_REASON_COPY['part-missing'];
    expect(screen.getAllByText(new RegExp(sentence))).toHaveLength(1);
    const group = screen.getByText(COPY.heldGroup(sentence, 2)).closest('details')!;
    expect(within(group).getByText('c.png')).toBeTruthy();
    expect(within(group).getByText('d.png')).toBeTruthy();
    const exports = screen.getAllByRole('button', { name: ROLE_COPY.exportCopy });
    expect(exports).toHaveLength(2);
    fireEvent.click(exports[0]!);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(download.mock.calls[0]![1]).toBe('a-result.png');
  }, 30_000);

  it('offers text on the whole photo where the product was not found, for this run only', async () => {
    store([auto('Sale', [caption], 't1')]);
    const saved = localStorage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale" recipeAutomationId="t1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    const offer = await screen.findByRole('button', { name: COPY.wholePhoto }, { timeout: 10_000 });
    fireEvent.click(offer);
    // The run says what changed in the step list too, and offers the way back.
    expect(await screen.findByText(COPY.wholePhotoOn)).toBeTruthy();
    expect(screen.getByText(COPY.wholePhotoStep('Add text under the product'))).toBeTruthy();
    await screen.findByRole('button', { name: COPY.wholePhotoOff }, { timeout: 10_000 });
    expect(screen.queryByText(new RegExp(RECORDED_HOLD_REASON_COPY['part-missing']))).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.wholePhoto })).toBeNull();
    expect(localStorage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(saved);
    fireEvent.click(screen.getByRole('button', { name: COPY.wholePhotoOff }));
    await screen.findByRole('button', { name: COPY.wholePhoto }, { timeout: 10_000 });
    expect(screen.queryByText(COPY.wholePhotoOn)).toBeNull();
  }, 30_000);

  it('does not offer the whole photo for a step that changes the product itself', async () => {
    store([auto('Both', [brighten, caption], 'b1')]);
    render(<ProjectRoleMethods project={project} selectedIds={['c', 'd']} repeatGoal="Both" recipeAutomationId="b1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(0, 2), {}, { timeout: 10_000 });
    expect(screen.queryByRole('button', { name: COPY.wholePhoto })).toBeNull();
  }, 30_000);

  it('opens a ready photo in the shared Inspect view, steps with J and K, and goes back to its tile', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    store([auto('Brighten', [brighten], 'r1')]);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: ROLE_COPY.inspect('a.png') }));
    const view = await screen.findByRole('dialog', { name: 'Inspect a.png' }, { timeout: 10_000 });
    expect(await within(view).findByRole('region', {}, { timeout: 10_000 })).toBeTruthy();
    expect(within(view).getByText('1 of 2')).toBeTruthy();
    fireEvent.keyDown(view, { key: 'k' });
    expect(within(view).getByText('1 of 2')).toBeTruthy();
    fireEvent.keyDown(view, { key: 'j' });
    expect(await screen.findByRole('dialog', { name: 'Inspect b.png' })).toBeTruthy();
    expect(await screen.findByRole('region', {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: ROLE_COPY.inspect('b.png') })));
    vi.unstubAllGlobals();
  }, 30_000);

  it('Cancel aborts the run and no further rows arrive', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    let release = () => undefined as void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = (async (_project: unknown, id: string) => { if (id === 'b') await gate; return pixels[id]!; }) as never;
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={slow} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    expect(await screen.findByText(ROLE_COPY.checking(1, 4), {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(await screen.findByText(COPY.recipeStopped(1, 4))).toBeTruthy();
    expect(screen.queryByText('b.png')).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.recipeStop })).toBeNull();
  }, 30_000);

  it('a role-method automation sharing its name with a recipe one opens its own method flow (fable F2)', async () => {
    const rows = [auto('Same Name', [brighten], 'role-1'), auto('Same Name', [brighten, caption], 'recipe-1')];
    store(rows);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Same Name" readSource={readSource} />);
    await screen.findByRole('region');
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(screen.queryByRole('button', { name: COPY.recipeRun })).toBeNull();
    expect(screen.queryByText(COPY.refused['adds-text'])).toBeNull();
  });

  it('a ready row shows before and after thumbnails made during the run (audit F5)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 });
    const row = screen.getByText('a.png').closest('li')!;
    const before = within(row).getByRole('img', { name: ROLE_COPY.rowBefore('a.png') });
    const after = within(row).getByRole('img', { name: ROLE_COPY.rowAfter('a.png') });
    expect(before.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(after.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(after.getAttribute('src')).not.toBe(before.getAttribute('src'));
  }, 30_000);

  it('after Cancel, Continue runs only the photos without a row; Start over is under More (audit F7)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    const reads: string[] = [];
    let release = () => undefined as void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let gated = true;
    const slow = (async (_project: unknown, id: string) => { reads.push(id); if (id === 'b' && gated) await gate; return pixels[id]!; }) as never;
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={slow} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.checking(1, 4), {}, { timeout: 10_000 });
    const cancel = screen.getByRole('button', { name: COPY.recipeStop });
    cancel.focus();
    fireEvent.click(cancel);
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(await screen.findByText(COPY.recipeStopped(1, 4))).toBeTruthy();
    // Focus moves to the run control instead of falling to the page (audit F9).
    const resume = screen.getByRole('button', { name: COPY.recipeContinue(3) });
    await waitFor(() => expect(document.activeElement).toBe(resume));
    expect(screen.getByText(ROLE_COPY.summary(1, 0))).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.recipeStartOver })).toBeTruthy();
    gated = false;
    await passSwapHold();
    fireEvent.click(resume);
    await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 });
    expect(reads.filter(id => id === 'a')).toHaveLength(1);
    expect(reads.filter(id => id === 'c')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: COPY.recipeStartOver })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.recipeAgain })).toBeTruthy();
  }, 30_000);

  it('names the automation, its steps and what the run covers before it starts', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={readSource} />);
    expect(await screen.findByRole('heading', { name: 'Brighten' })).toBeTruthy();
    expect(screen.getByText('Brighten the product')).toBeTruthy();
    const scope = screen.getByText(COPY.recipeScope(4));
    expect(scope.closest('.sr-only')).toBeNull();
    expect(COPY.recipeScope(4)).toBe('Runs on 4 photos in this project. Nothing is saved until you export.');
  });

  it('Try on One Photo runs one photo, shows it before and after, then the primary runs only the others', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    const reads: string[] = [];
    const counted = ((_project: unknown, id: string) => { reads.push(id); return Promise.resolve(pixels[id]!); }) as never;
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={counted} />);
    const tryOne = await screen.findByRole('button', { name: COPY.recipeTryOne });
    tryOne.focus();
    fireEvent.click(tryOne);
    const others = await screen.findByRole('button', { name: COPY.recipeRunOthers(3) }, { timeout: 10_000 });
    expect(reads).toEqual(['a']);
    expect(screen.getByRole('img', { name: ROLE_COPY.rowBefore('a.png') })).toBeTruthy();
    expect(screen.getByRole('img', { name: ROLE_COPY.rowAfter('a.png') })).toBeTruthy();
    expect(screen.getByText(COPY.afterRun)).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(others));
    await passSwapHold();
    fireEvent.click(others);
    await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 });
    expect(reads.filter(id => id === 'a')).toHaveLength(1);
    // Everything has a result: Export is the one filled button and takes the focus Stop left.
    const exportReady = screen.getByRole('button', { name: ROLE_COPY.exportReady });
    await waitFor(() => expect(document.activeElement).toBe(exportReady));
    expect(exportReady.className).toContain('bg-action');
    expect(screen.getByRole('button', { name: COPY.recipeAgain }).className).not.toContain('bg-action');
  }, 30_000);

  it('while it runs there is one button, Stop, and the page says what closing does', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    let release = () => undefined as void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = (async (_project: unknown, id: string) => { if (id === 'b') await gate; return pixels[id]!; }) as never;
    const { container } = render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={slow} />);
    const run = await screen.findByRole('button', { name: COPY.recipeRun });
    run.focus();
    fireEvent.click(run);
    await screen.findByText(ROLE_COPY.checking(1, 4), {}, { timeout: 10_000 });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.recipeStop }));
    expect(screen.queryByRole('button', { name: COPY.recipeRun })).toBeNull();
    expect(screen.getByText(COPY.whileRunning)).toBeTruthy();
    expect(container.querySelector<HTMLElement>('[data-run-progress] > span')!.style.transform).toBe('translateX(-75%)');
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 50)); });
  }, 30_000);

  it('Export Ready Photos… keeps focus and the summary while it exports (audit F9)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(2, 2), {}, { timeout: 10_000 });
    const button = screen.getByRole('button', { name: ROLE_COPY.exportReady });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
    expect(button.isConnected).toBe(true);
    expect(screen.getByText(ROLE_COPY.summary(2, 2))).toBeTruthy();
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull());
    expect(document.activeElement).toBe(button);
  }, 30_000);

  it('runs only the selected photos and says so (audit F1)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    const reads: string[] = [];
    const counted = ((_project: unknown, id: string) => { reads.push(id); return Promise.resolve(pixels[id]!); }) as never;
    render(<ProjectRoleMethods project={project} selectedIds={['b', 'd']} repeatGoal="Brighten" recipeAutomationId="r1" readSource={counted} />);
    expect(await screen.findByText(COPY.recipeScopeSelected(2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(1, 1), {}, { timeout: 10_000 });
    expect([...new Set(reads)].sort()).toEqual(['b', 'd']);
  }, 30_000);

  it('a project over 300 photos runs in turns of 300 under one Cancel (audit F1)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    const tiny = shot(8);
    const many = { ...project, documents: Array.from({ length: 301 }, (_, i) => ({ id: `n${i}`, title: `n${i}.png`, source: { kind: 'file' } })) } as unknown as LibraryProject;
    const reads: string[] = [];
    const counted = ((_project: unknown, id: string) => { reads.push(id); return Promise.resolve(tiny); }) as never;
    render(<ProjectRoleMethods project={many} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1" readSource={counted} />);
    expect(await screen.findByText(COPY.recipeScope(301))).toBeTruthy();
    expect(screen.queryByText(ROLE_COPY.chooseFewer)).toBeNull();
    const run = screen.getByRole('button', { name: COPY.recipeRun }) as HTMLButtonElement;
    expect(run.disabled).toBe(false);
    fireEvent.click(run);
    await waitFor(() => expect(screen.queryByText(/^\d+ of \d+ ready/)).not.toBeNull(), { timeout: 60_000 });
    expect(reads).toHaveLength(301);
    expect(new Set(reads).size).toBe(301);
    expect(screen.queryByText(ROLE_COPY.loadFailed)).toBeNull();
  }, 90_000);
});
