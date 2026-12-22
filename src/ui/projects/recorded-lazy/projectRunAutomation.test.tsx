// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { recordedFontMissingSentenceV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1 } from '@/lib/automation/recorded/recordedDocumentRender';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { LibraryProject } from '@/lib/library/types';
import { createTextContent } from '@/model/Layer';
import { ProjectRoleMethods } from '@/ui/projects/project-methods-lazy/ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

import { PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationChoicesV1 } from './projectRunAutomationModel';
import { projectRunAutomationUnreadableRowsCopy } from './projectRunAutomationCopy';
import { projectRunAutomationBlockerV1, projectRunAutomationRouteV1 } from './projectRunAutomationRoute';
import { ProjectRunAutomationPicker } from './ProjectRunAutomationPicker';

afterEach(cleanup);

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const roleOnly: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'Brighten', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };

function storageWith(rows: unknown[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}

describe('project Run Automation… routing', () => {
  it('a role-only automation goes to the role methods, anything with document steps to the recipe batch', () => {
    expect(projectRunAutomationRouteV1(roleOnly)).toEqual({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
    const stored = sampleRecordedAutomationJson();
    const choices = projectRunAutomationChoicesV1(storageWith([stored]));
    expect(choices.status).toBe('readable');
    if (choices.status !== 'readable') return;
    expect(projectRunAutomationRouteV1(choices.automations[0]!).route).toBe('recipe-batch');
  });

  it('reads a saved automation in the shape main writes today, and never writes', () => {
    const storage = storageWith([sampleRecordedAutomationJson()]);
    const choices = projectRunAutomationChoicesV1(storage);
    expect(choices).toMatchObject({ status: 'readable', automations: [{ id: 'automation-1', name: 'Bright product with sale text' }] });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('the picker lists saved automations and hands the chosen route back', async () => {
    const onRoute = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} storage={storageWith([sampleRecordedAutomationJson(), roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Brighten' }));
    expect(onRoute).toHaveBeenCalledWith({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
  });

  it('says so when nothing is saved, or the saved list cannot be read', async () => {
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storageWith([])} />);
    expect(await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeTruthy();
    cleanup();
    // The project screen draws the same line in the shared empty state.
    render(<ProjectRunAutomationPicker emptyView={(message) => <div data-testid="empty-view">{message}</div>} onClose={() => undefined} onRoute={() => undefined} storage={storageWith([])} />);
    expect((await screen.findByTestId('empty-view')).textContent).toBe(PROJECT_RUN_AUTOMATION_COPY.empty);
    cleanup();
    // A stored value that is not a list at all is the only "cannot be read" case now.
    const notAList = { getItem: (key: string) => (key === RECORDED_AUTOMATIONS_STORAGE_KEY ? '{"bad":true}' : null), setItem: vi.fn(), removeItem: vi.fn() };
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={notAList} />);
    expect(await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.unreadable)).toBeTruthy();
    cleanup();
    // One unreadable row is kept in storage but no longer hides the readable ones (u-steerrows).
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storageWith([{ bad: true }, roleOnly])} />);
    expect(await screen.findByRole('button', { name: 'Brighten' })).toBeTruthy();
  });

  it('a text automation is offered: the renderer draws text, so it routes to the run with no refusal (rec-textrun-ui)', async () => {
    const onRoute = vi.fn();
    const caption = { ...roleOnly, id: 'cap', name: 'Sale caption', steps: [{ id: 't', say: 'Add text', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } }, binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' }] } as unknown as RecordedAutomationV1;
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} onOpenInEditor={vi.fn()} storage={storageWith([caption, roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sale caption' }));
    expect(onRoute).toHaveBeenCalledWith(expect.objectContaining({ route: 'recipe-batch', automationId: 'cap' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.openInEditor })).toBeNull();
  });

  it('an unsupported document step is still refused with its reason and Open in editor (opus F1)', async () => {
    const onRoute = vi.fn();
    const onOpenInEditor = vi.fn();
    const resize = { ...roleOnly, id: 'c1', name: 'Square canvas', steps: [{ id: 's2', say: 'Resize the canvas', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'document', literal: { type: 'resize-canvas', width: 800, height: 800, anchor: 'center' }, binding: { kind: 'literal' }, status: 'decided' }] } as unknown as RecordedAutomationV1;
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} onOpenInEditor={onOpenInEditor} storage={storageWith([resize, roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Square canvas' }));
    expect(onRoute).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(`Square canvas${PROJECT_RUN_AUTOMATION_COPY.refused['resizes-canvas']}`);
    fireEvent.click(screen.getByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.openInEditor }));
    expect(onOpenInEditor).toHaveBeenCalledTimes(1);
  });

  it('a canvas resize is refused for its canvas size, not as a layer change, and the line names the automation (fable)', async () => {
    const resize = { ...roleOnly, id: 'c1', name: 'Square canvas', steps: [{ id: 's2', say: 'Resize the canvas', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'document', literal: { type: 'resize-canvas', width: 800, height: 800, anchor: 'center' }, binding: { kind: 'literal' }, status: 'decided' }] } as unknown as RecordedAutomationV1;
    expect(projectRunAutomationBlockerV1(resize)).toBe('resizes-canvas');
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={vi.fn()} storage={storageWith([resize, roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Square canvas' }));
    const line = screen.getByRole('status').textContent!;
    expect(line).not.toMatch(/layers/);
    expect(line).toMatch(/Square canvas/);
    expect(line).toMatch(/canvas size/);
  });

  it('the blocker follows RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1: renderable kinds pass, others keep their reason', () => {
    const text = (type: string) => ({ ...roleOnly, steps: [{ id: 't', say: 'Doc step', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
      literal: type === 'add-text-layer' ? { type, text: { content: 'SALE', fontSize: 12, position: { x: 4, y: 4 } } } : { type, width: 800, height: 800, anchor: 'center' },
      binding: { kind: 'literal' }, status: 'decided' }] } as unknown as RecordedAutomationV1);
    for (const kind of RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1) expect(projectRunAutomationBlockerV1(text(kind))).toBeNull();
    expect(projectRunAutomationBlockerV1(text('resize-canvas'))).toBe('resizes-canvas');
  });

  it('names the reason: unrepeatable steps and empty automations', () => {
    expect(projectRunAutomationBlockerV1(roleOnly)).toBeNull();
    expect(projectRunAutomationBlockerV1({ ...roleOnly, steps: [] })).toBe('nothing-to-do');
  });

  it('the role-method route still opens the methods with the repeat goal', async () => {
    const onRoute = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} storage={storageWith([roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Brighten' }));
    expect(onRoute).toHaveBeenCalledWith({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/can't be opened in this version/)).toBeNull();
  });

  it('each row says how many steps it has, or that it cannot run on a project, before it is chosen', async () => {
    const resize = { ...roleOnly, id: 'c1', name: 'Square canvas', steps: [{ id: 's2', say: 'Resize the canvas', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'document', literal: { type: 'resize-canvas', width: 800, height: 800, anchor: 'center' }, binding: { kind: 'literal' }, status: 'decided' }] } as unknown as RecordedAutomationV1;
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={vi.fn()} storage={storageWith([resize, roleOnly])} />);
    const describedBy = (button: HTMLElement) => document.getElementById(button.getAttribute('aria-describedby')!)!.textContent;
    expect(describedBy(await screen.findByRole('button', { name: 'Square canvas' }))).toBe(PROJECT_RUN_AUTOMATION_COPY.cannotRun);
    expect(describedBy(screen.getByRole('button', { name: 'Brighten' }))).toBe('1 step');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('counts skipped rows in plain words', () => {
    expect(PROJECT_RUN_AUTOMATION_COPY.label).toBe('Run Automation…');
    expect(PROJECT_RUN_AUTOMATION_COPY.close).toBe('Close');
    expect(PROJECT_RUN_AUTOMATION_COPY.title).toBe('Run Automation');
    expect(PROJECT_RUN_AUTOMATION_COPY.empty).toBe('No automations yet. Press Record in the History panel, edit a photo, then Stop. Steps from Save These Steps… are under Apply Recorded Steps….');
    expect(projectRunAutomationUnreadableRowsCopy(1)).toBe("1 saved automation can't be opened in this version.");
    expect(projectRunAutomationUnreadableRowsCopy(2)).toBe("2 saved automations can't be opened in this version.");
  });

  it('shows one quiet line when rows were skipped, next to the readable ones', async () => {
    const storage = storageWith([{ bad: true }, roleOnly, { id: 'future', schema: 'recorded-automation-v9' }]);
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storage} />);
    expect(await screen.findByRole('button', { name: 'Brighten' })).toBeTruthy();
    expect(screen.getByText(projectRunAutomationUnreadableRowsCopy(2))).toBeTruthy();
    expect(screen.queryByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('only unreadable rows: says they can\'t be opened, not that nothing is saved', async () => {
    const storage = storageWith([{ bad: true }]);
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storage} />);
    expect(await screen.findByText(projectRunAutomationUnreadableRowsCopy(1))).toBeTruthy();
    expect(screen.queryByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
});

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

/** jsdom has no 2D canvas: every glyph is a `size * 0.6` wide box that fillText paints white. Other elements stay real. */
function fakeTextCanvas(fontReady: boolean) {
  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    if (tag !== 'canvas') return realCreate(tag, options);
    const canvas = { width: 0, height: 0, getContext: (): unknown => null };
    let buffer: Uint8ClampedArray | null = null;
    const ctx = {
      font: '', fillStyle: '', textAlign: 'left', textBaseline: 'alphabetic',
      size() { return Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10); },
      clearRect() { buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4); },
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
      measureText(value: string) {
        const s = this.size();
        const top = this.textBaseline === 'top';
        return { width: value.length * s * 0.6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: value.length * s * 0.6,
          actualBoundingBoxAscent: top ? 0 : s * 0.8, actualBoundingBoxDescent: top ? s : s * 0.2, fontBoundingBoxAscent: s * 0.8, fontBoundingBoxDescent: s * 0.2 };
      },
      fillText(value: string, x: number, y: number) {
        const s = this.size();
        const y0 = this.textBaseline === 'top' ? y : y - s * 0.8;
        buffer ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
        for (let py = Math.max(0, Math.floor(y0)); py < Math.min(canvas.height, y0 + s); py += 1)
          for (let px = Math.max(0, Math.floor(x)); px < Math.min(canvas.width, x + value.length * s * 0.6); px += 1)
            buffer.set([255, 255, 255, 255], (py * canvas.width + px) * 4);
      },
      getImageData() { return { data: buffer ?? new Uint8ClampedArray(canvas.width * canvas.height * 4) }; },
    };
    canvas.getContext = () => ctx;
    return canvas as unknown as HTMLElement;
  }) as typeof document.createElement);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { check: () => fontReady } });
}

describe('a text automation on a whole project, real recorded runner (rec-textrun-ui)', () => {
  const caption: RecordedStepV1 = {
    id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
  };
  const textAuto: RecordedAutomationV1 = { ...roleOnly, id: 'cap', name: 'Sale caption', steps: [caption] };
  const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(256), b: shot(200), c: shot(64, true) };
  const project = { id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
    documents: Object.keys(pixels).map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })) } as unknown as LibraryProject;
  const readSource = ((_project: unknown, id: string) => Promise.resolve(pixels[id]!)) as never;

  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); delete (document as { fonts?: unknown }).fonts; });

  it('reaches Run on Photos with no refusal and yields Ready rows', async () => {
    fakeTextCanvas(true);
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([textAuto]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap" readSource={readSource} onOpenInEditor={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.recipeRun }));
    expect(await screen.findByText(ROLE_COPY.summary(2, 1), {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: ROLE_COPY.exportCopy })).toHaveLength(2);
    expect(screen.queryByText(new RegExp(PROJECT_RUN_AUTOMATION_COPY.heldNeedsEditor))).toBeNull();
  }, 30_000);

  it('a missing font holds with one sentence and its own glyph, no repeated tooltip', async () => {
    fakeTextCanvas(false);
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([textAuto]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap" readSource={readSource} onOpenInEditor={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.recipeRun }));
    const sentence = recordedFontMissingSentenceV1(createTextContent(1, 1).fontFamily);
    const line = await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.heldGroup(sentence, 2), {}, { timeout: 10_000 });
    expect(screen.queryByText(new RegExp(PROJECT_RUN_AUTOMATION_COPY.heldNeedsEditor))).toBeNull();
    expect(document.querySelectorAll('[title*="available on this device"]')).toHaveLength(0);
    expect(line.querySelector('[data-glyph="text"]')).toBeTruthy();
  }, 30_000);
});

describe('text glyph only for renderer holds', () => {
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); delete (document as { fonts?: unknown }).fonts; });
  it('a photo with no product keeps the outline glyph; only renderer text holds get the text glyph', async () => {
    fakeTextCanvas(true);
    const caption = { id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' } as RecordedStepV1;
    const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(256), c: shot(64, true) };
    const project = { id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
      documents: Object.keys(pixels).map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })) } as unknown as LibraryProject;
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([{ ...roleOnly, id: 'cap', name: 'Sale caption', steps: [caption] }]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap"
      readSource={((_p: unknown, id: string) => Promise.resolve(pixels[id]!)) as never} onOpenInEditor={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.recipeRun }));
    const line = await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.heldGroup("Couldn't find the product", 1), {}, { timeout: 10_000 });
    expect(line.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe('outline');
  }, 30_000);
});

describe('a role tier the project runner cannot draw is refused from the steps (rec-runblocker)', () => {
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); delete (document as { fonts?: unknown }).fonts; });
  const caption = { id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' } as RecordedStepV1;
  const frame = () => ({ kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] });
  const square = { id: 'square', say: 'Square frame around the product', from: { historyIndex: 5, producer: 'operator-resize-canvas' },
    kind: 'reframe', literal: frame(), binding: { kind: 'frame', frame: frame() }, status: 'decided' } as unknown as RecordedStepV1;
  const layer = (id: string, literal: Record<string, unknown>) => ({ id, say: 'A layer', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id, intent: 'Edit', ...literal }, binding: { kind: 'role', where: literal.where }, status: 'decided' }) as unknown as RecordedStepV1;
  const auto = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 => ({ ...roleOnly, id: 'mix', name: 'Framed caption', steps });

  it('F-reframe: a frame with a text step is refused for its canvas size, and no photo is read', async () => {
    const mixed = auto([caption, square]);
    expect(projectRunAutomationRouteV1(mixed).route).toBe('recipe-batch');
    expect(projectRunAutomationBlockerV1(mixed)).toBe('resizes-canvas');
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([mixed]));
    let reads = 0;
    const project = { id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
      documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })) } as unknown as LibraryProject;
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Framed caption" recipeAutomationId="mix"
      readSource={(() => { reads += 1; return Promise.resolve(shot(64)); }) as never} onOpenInEditor={vi.fn()} />);
    expect(await screen.findByText(new RegExp(PROJECT_RUN_AUTOMATION_COPY.refused['resizes-canvas']), {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.recipeRun })).toBeNull();
    expect(reads).toBe(0);
  }, 30_000);

  it('a layer the runner cannot preview is refused as needing the editor', () => {
    const fill = layer('f', { kind: 'patch', where: { role: 'backdrop' }, source: { fill: [255, 255, 255] }, detail: 'none' });
    expect(projectRunAutomationBlockerV1(auto([caption, fill]))).toBe('needs-the-editor');
    const ring = layer('r', { kind: 'adjust', where: { ring: { role: 'subject' }, px: 4 }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } });
    expect(projectRunAutomationBlockerV1(auto([caption, ring]))).toBe('needs-the-editor');
  });

  it('text-only and adjust-plus-text automations still run; a role-only frame still goes to the role methods', () => {
    expect(projectRunAutomationBlockerV1(auto([caption]))).toBeNull();
    expect(projectRunAutomationBlockerV1(auto([brighten, caption]))).toBeNull();
    expect(projectRunAutomationBlockerV1(auto([brighten]))).toBeNull();
    const framedOnly = auto([brighten, square]);
    expect(projectRunAutomationRouteV1(framedOnly).route).toBe('role-method');
    expect(projectRunAutomationBlockerV1(framedOnly)).toBeNull();
  });
});
