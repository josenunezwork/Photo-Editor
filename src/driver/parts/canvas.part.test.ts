// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  editor: {
    hubOpen: false,
    document: { width: 400, height: 300 } as { width: number; height: number } | null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
  },
}));

vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => h.editor } }));
vi.mock('./navigate.part', () => ({ CANVAS_CONTAINER_SELECTOR: 'section[data-effect-comparison-active]' }));

const { default: canvasPart, photoPointFor, photoRectFor } = await import('./canvas.part');

const ORIGIN = { left: 240, top: 72 };

function mountContainer(): void {
  const section = document.createElement('section');
  section.setAttribute('data-effect-comparison-active', 'false');
  section.getBoundingClientRect = () => new DOMRect(ORIGIN.left, ORIGIN.top, 1200, 800);
  document.body.appendChild(section);
}

function installed() {
  return canvasPart.install({ window, document, build: { mode: 'dev', agentic: false, sha: null } });
}

afterEach(() => {
  document.body.innerHTML = '';
  h.editor.hubOpen = false;
  h.editor.document = { width: 400, height: 300 };
});

describe('photoPoint / photoRect', () => {
  it.each([1, 0.5, 2])('maps the document corners at zoom %s with a pan offset', (zoom) => {
    mountContainer();
    h.editor.viewport = { zoom, panX: 37, panY: -19 };
    const driver = installed();
    const left = ORIGIN.left + 37;
    const top = ORIGIN.top - 19;
    expect(driver.photoPoint!(0, 0)).toEqual({ x: left, y: top });
    expect(driver.photoPoint!(1, 1)).toEqual({ x: left + 400 * zoom, y: top + 300 * zoom });
    expect(driver.photoPoint!(0.5, 0.5)).toEqual({ x: left + 200 * zoom, y: top + 150 * zoom });
    const rect = driver.photoRect!()!;
    expect([rect.x, rect.y, rect.width, rect.height]).toEqual([left, top, 400 * zoom, 300 * zoom]);
  });

  it("inverts the editor's pointer mapping (client - origin - pan) / zoom", () => {
    mountContainer();
    h.editor.viewport = { zoom: 0.5, panX: 10, panY: 20 };
    const point = installed().photoPoint!(0.25, 0.75)!;
    const { zoom, panX, panY } = h.editor.viewport;
    expect((point.x - ORIGIN.left - panX) / zoom).toBeCloseTo(100);
    expect((point.y - ORIGIN.top - panY) / zoom).toBeCloseTo(225);
  });

  it('is null with the hub open, no document, no container, or a fraction outside 0..1', () => {
    mountContainer();
    const driver = installed();
    expect(driver.photoPoint!(1.5, 0)).toBeNull();
    expect(driver.photoPoint!(Number.NaN, 0)).toBeNull();
    h.editor.hubOpen = true;
    expect(driver.photoRect!()).toBeNull();
    h.editor.hubOpen = false;
    h.editor.document = null;
    expect(driver.photoRect!()).toBeNull();
    h.editor.document = { width: 400, height: 300 };
    document.body.innerHTML = '';
    expect(driver.photoRect!()).toBeNull();
  });

  it('refuses a view with no drawable size', () => {
    const view = { zoom: 0, panX: 0, panY: 0, width: 10, height: 10, originX: 0, originY: 0 };
    expect(photoRectFor(view)).toBeNull();
    expect(photoPointFor({ ...view, zoom: 1, width: 0 }, 0, 0)).toBeNull();
  });
});
