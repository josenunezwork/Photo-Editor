/** The commands Ask is given, taken from the real menu bar: no copy of the list is kept, so the exam cannot fall behind it. */
import { createRequire } from 'node:module';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

/** A photo on the page with a headline and a logo over it: what most people have open when they ask. */
export const EXAM_PHOTO = { documentId: 'exam', width: 4000, height: 3000 } as const;

/** jsdom comes without types; the exam needs one window of it. */
const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string, options: object) => { window: Window & typeof globalThis } };

function installPage(): void {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const page = globalThis as unknown as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(window)) {
    if (name in globalThis) continue;
    page[name] = (window as unknown as Record<string, unknown>)[name];
  }
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
  page.window = globalThis;
  page.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  page.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  page.addEventListener = window.addEventListener.bind(window);
  page.removeEventListener = window.removeEventListener.bind(window);
  page.dispatchEvent = window.dispatchEvent.bind(window);
}

type Page = ReturnType<typeof import('@/state/editorStore').useEditorStore.getState>['document'];
let openPage: ((named: readonly string[]) => void) | null = null;
/** Opens the page with a layer more for every name in `named` it has not got yet; a layer's id is its name in small letters. */
export const openExamPage = (named: readonly string[]): void => openPage!(named);

export async function readExamCommands(): Promise<readonly PaletteCommand[]> {
  installPage();
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { flushSync } = await import('react-dom');
  const { MenuBar } = await import('@/ui/layout/MenuBar');
  const { EditorCommandRegistryProvider, useEditorCommandRegistry } = await import('@/ui/automation/shared/EditorCommandRegistry');
  const { CanvasActionsProvider } = await import('@/ui/canvas/CanvasActionsContext');
  const { TooltipProvider } = await import('@/ui/primitives/Tooltip');
  const { createDocument } = await import('@/model/Document');
  const { createRasterLayer } = await import('@/model/Layer');
  const { useEditorStore } = await import('@/state/editorStore');
  const { width, height } = EXAM_PHOTO;
  useEditorStore.getState().setDocument(createDocument({ name: 'Exam', width, height, layers: [
    createRasterLayer({ id: 'photo', name: 'Photo', width, height }), createRasterLayer({ id: 'headline', name: 'Headline', width: 900, height: 200 }),
    createRasterLayer({ id: 'logo', name: 'Logo', width: 400, height: 400 }),
  ], activeLayerId: 'headline' }));
  useEditorStore.setState({ hubOpen: false });
  const plainPage = useEditorStore.getState().document!, pages = new Map<string, Page>([['', plainPage]]);
  openPage = named => {
    // The photo at the bottom answers to "background" already.
    const more = [...new Set(named.map(name => name.toLowerCase()))].filter(id => id !== 'background' && !plainPage.layers.some(layer => layer.id === id)), key = more.join('|');
    if (!pages.has(key)) pages.set(key, { ...plainPage, layers: [...plainPage.layers, ...more.map(id => createRasterLayer({ id, name: id, width: 400, height: 400 }))] });
    if (useEditorStore.getState().document !== pages.get(key)) useEditorStore.setState({ document: pages.get(key)! });
  };
  let read: (() => readonly PaletteCommand[]) | null = null;
  const Reader = () => { read = useEditorCommandRegistry().getCommands; return null; };
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  flushSync(() => root.render(createElement(CanvasActionsProvider, null, createElement(EditorCommandRegistryProvider, null,
    createElement(TooltipProvider, null, createElement(MenuBar), createElement(Reader))))));
  // The photo menus load after the first render, and the menu bar registers nothing until they are there.
  for (let tries = 0; tries < 200 && read!().length === 0; tries += 1) await new Promise(resolve => setTimeout(resolve, 50));
  const commands = [...read!()];
  if (commands.length < 400) throw new Error(`The menu bar registered only ${commands.length} commands.`);
  return commands;
}
