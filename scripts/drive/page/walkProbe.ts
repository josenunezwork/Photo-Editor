/**
 * What `npm run app:walk` reads in the page: the open photo, its History, its drawn pixels, the notices and the controls
 * that can be pressed. Loaded into a dev-server page with `import('/scripts/drive/page/walkProbe.ts')`; nothing under
 * `src/` imports it, so it is in no build. It reads only: the walk itself presses real keys and a real mouse.
 */
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandPaletteDisplayTitle } from '@/lib/command/commandPaletteCopy';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

export interface WalkControl {
  readonly name: string;
  readonly role: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WalkReading {
  /** The words of a "stopped working" panel, or null. */
  readonly stopped: string | null;
  readonly errors: readonly { readonly message: string; readonly stack: string | null }[];
  /** Failure notices on screen now (tone `error`). */
  readonly failures: readonly string[];
  readonly undo: number;
  readonly redo: number;
  readonly photo: { readonly id: string; readonly name: string; readonly state: string; readonly width: number; readonly height: number; readonly layers: number } | null;
  readonly tabs: number;
  readonly dialog: string | null;
  readonly hub: boolean;
  /** Changing photos or saving right now. */
  readonly busy: boolean;
  /** The longest time the page's own clock stood still since the last reading. */
  readonly stoodStillMs: number;
}

export interface WalkPicture {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly hash: string;
  /** Any pixel that is not fully see-through. */
  readonly filled: boolean;
  /** More than one flat colour: a window that shows one is not showing this. */
  readonly varied: boolean;
}

export interface WalkDifference {
  readonly pixels: number;
  readonly share: number;
  /** The largest difference in one channel, 0 to 255, colour weighed by how far it shows. */
  readonly largest: number;
}

const AREAS = {
  rail: '#editor-tool-rail',
  options: '[data-tool-options-bar]',
  view: '#canvas-workspace',
  tabs: '[data-document-tab-strip]',
  dock: '#editor-panel-dock',
  menu: '[role="menu"], [role="listbox"]',
  dialog: '[role="dialog"], [role="alertdialog"]',
} as const;
export type WalkArea = keyof typeof AREAS;

const CONTROL = 'button, [role="tab"], [role="slider"], [role="spinbutton"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="combobox"], input';
const SAMPLE_EDGE = 512;

/** A number for each layer list and History: Undo gives a revision number out twice, an object only once, and cut pixels leave the list as it was. */
const states = new WeakMap<object, number>();
let lastState = 0;
function stateOf(value: object): number {
  const known = states.get(value) ?? (lastState += 1);
  states.set(value, known);
  return known;
}

const pictures = new Map<string, { width: number; height: number; data: Uint8Array }>();
let stoodStill = 0;
let lastBeat = performance.now();
setInterval(() => {
  const now = performance.now();
  stoodStill = Math.max(stoodStill, now - lastBeat - 50);
  lastBeat = now;
}, 50);

function shown(node: Element): DOMRect | null {
  const box = node.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && getComputedStyle(node).visibility !== 'hidden' ? box : null;
}

function nameOf(node: Element): string {
  const by = node.getAttribute('aria-labelledby');
  const label = node.getAttribute('aria-label') ?? (by ? by.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : null)
    ?? (node instanceof HTMLInputElement ? node.labels?.[0]?.textContent ?? node.placeholder : null);
  return (label || node.textContent || '').replace(/\s+/gu, ' ').trim();
}

/** The dialog on top, or the open menu. A list that belongs to a panel is not in anybody's way. */
function openDialog(): Element | null {
  const all = [...document.querySelectorAll(`${AREAS.dialog}, ${AREAS.menu}`)].filter((node) => shown(node) && node.getAttribute('aria-hidden') !== 'true' && !node.closest(AREAS.dock));
  return all.at(-1) ?? null;
}

/** The panel of the dock with this name, by the button in its header; Looks stand inside Adjust. */
function panel(name: string): Element | null {
  if (name === 'Looks') return document.querySelector(`${AREAS.dock} [data-look-preset-id]`)?.parentElement?.parentElement ?? null;
  const header = [...document.querySelectorAll(`${AREAS.dock} button[aria-label]`)]
    .find((node) => new RegExp(`^(?:Collapse|Expand) ${name} panel`, 'u').test(node.getAttribute('aria-label') ?? ''));
  return header?.closest('section') ?? null;
}

function reach(node: Element): WalkControl | null {
  const box = shown(node);
  if (!box || node.matches(':disabled, [aria-disabled="true"]')) return null;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(node.contains(hit) || hit.contains(node))) return null;
  return { name: nameOf(node), role: node.getAttribute('role') ?? node.tagName.toLowerCase(), x: box.x, y: box.y, width: box.width, height: box.height };
}

const walk = {
  read(): WalkReading {
    const editor = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const stop = [...document.querySelectorAll('h1, h2, [role="alert"], [role="status"], p')].find((node) => /stopped working(?: again)?\b/iu.test(node.textContent ?? '') && shown(node));
    const dialog = openDialog();
    const report: WalkReading = {
      stopped: stop ? (stop.textContent ?? '').trim().slice(0, 160) : null,
      errors: (window.__gimpshopDriver?.errors?.() ?? []).map(({ message, stack }) => ({ message, stack })),
      failures: [...document.querySelectorAll('[data-notification-tone="error"]')].map((node) => (node.querySelector('[id*="-toast-"]') ?? node).textContent?.trim().slice(0, 240) ?? ''),
      undo: editor.history.undoStack.length,
      redo: editor.history.redoStack.length,
      photo: editor.document && { id: editor.document.id, name: editor.document.name, state: `${stateOf(editor.document.layers).toString()}-${stateOf(editor.history).toString()}`, width: editor.document.width, height: editor.document.height, layers: editor.document.layers.length },
      tabs: tabs.tabs.length,
      dialog: dialog ? nameOf(dialog).slice(0, 80) || dialog.getAttribute('role') : null,
      hub: editor.hubOpen,
      busy: tabs.busy || tabs.transitioning,
      stoodStillMs: Math.round(Math.max(stoodStill, performance.now() - lastBeat - 50)),
    };
    stoodStill = 0;
    return report;
  },

  /** What can be pressed in one part of the window; `part` names a panel of the dock. */
  controls(area: WalkArea, part?: string): WalkControl[] {
    const root = area === 'dialog' ? openDialog() : part ? panel(part) : document.querySelector(AREAS[area]);
    if (!root) return [];
    return [...root.querySelectorAll(CONTROL)].map(reach).filter((control) => control !== null);
  },

  /** Scrolls the first control of this name into view, so that `controls` lists it. */
  reveal(area: WalkArea, name: string, part?: string): boolean {
    const root = area === 'dialog' ? openDialog() : part ? panel(part) : document.querySelector(AREAS[area]);
    const node = [...root?.querySelectorAll(CONTROL) ?? []].find((entry) => nameOf(entry) === name);
    node?.scrollIntoView({ block: 'nearest' });
    return node !== undefined;
  },

  panelNames(): string[] {
    return [...document.querySelectorAll(`${AREAS.dock} button[aria-label]`)]
      .map((node) => /^(?:Collapse|Expand) (.+?) panel/u.exec(node.getAttribute('aria-label') ?? '')?.[1])
      .filter((name) => name !== undefined);
  },

  /** The photos of the open project, on its grid. */
  tiles(): WalkControl[] {
    return [...document.querySelectorAll('[data-project-photo-target]')].map(reach).filter((control) => control !== null);
  },

  rows(): { index: number; box: WalkControl; controls: WalkControl[] }[] {
    return [...document.querySelectorAll('[data-layer-id][role="row"]')].map((row, index) => ({ index, box: reach(row), controls: [...row.querySelectorAll('button')].map(reach).filter((control) => control !== null) }))
      .flatMap(({ index, box, controls }) => (box ? [{ index, box, controls }] : []));
  },

  commands(): { id: string; title: string; group: string }[] {
    const list = (window as unknown as { gimpshopAutomation?: { listEditorCommands(o: object): { commands: PaletteCommand[] } } }).gimpshopAutomation;
    return (list?.listEditorCommands({ limit: 2000, includeDisabled: false }).commands ?? []).map((command) => ({ id: command.id, title: commandPaletteDisplayTitle(command), group: command.group }));
  },

  /** The part of the photo that is on screen, in client pixels. */
  stage(): { x: number; y: number; width: number; height: number; whole: boolean } | null {
    const photo = window.__gimpshopDriver?.photoRect?.();
    const room = document.querySelector(AREAS.view)?.getBoundingClientRect();
    if (!photo || !room) return null;
    const x = Math.max(photo.left, room.left);
    const y = Math.max(photo.top, room.top);
    const width = Math.min(photo.right, room.right) - x;
    const height = Math.min(photo.bottom, room.bottom) - y;
    return width > 8 && height > 8 ? { x, y, width, height, whole: width * height > photo.width * photo.height * 0.98 } : null;
  },

  history(): string[] {
    return useEditorStore.getState().history.undoStack.map((command) => command.label);
  },

  layers(): string[] {
    const photo = useEditorStore.getState().document;
    return (photo?.layers ?? []).map((layer) => {
      const parent = photo!.layers.findIndex((entry) => entry.id === layer.parentId);
      const at = layer.quad ? 'corners' : [layer.offset.x, layer.offset.y, layer.size.w, layer.size.h, layer.rotation].map((value) => Math.round(value * 100) / 100).join(' ');
      return [layer.name, layer.type, layer.visible ? 'shown' : 'hidden', `${Math.round(layer.opacity * 100).toString()}%`, layer.blendMode, at, layer.hasMask ? 'mask' : 'no mask',
        `inside ${parent.toString()}`, ...layer.effects.map((effect) => effect.type), ...layer.styles.map((style) => style.type)].join(' | ');
    });
  },

  /** Draws the open photo small and keeps it under `key`. Null while the app cannot draw it. */
  picture(key: string): WalkPicture | null {
    let drawn;
    try {
      drawn = useEditorStore.getState().resourceBridge?.captureCompositeSample(SAMPLE_EDGE);
    } catch {
      return null;
    }
    if (!drawn) return null;
    const { width, height } = drawn;
    const data = new Uint8Array(drawn.data);
    let hash = 0x811c9dc5;
    let filled = false;
    let darkest = 255;
    let lightest = 0;
    for (let index = 0; index < data.length; index += 1) {
      hash = Math.imul(hash ^ data[index]!, 0x01000193) >>> 0;
      if (index % 4 === 3 && data[index]! > 0) filled = true;
      if (index % 4 === 1 && data[index + 2]! === 255) {
        darkest = Math.min(darkest, data[index]!);
        lightest = Math.max(lightest, data[index]!);
      }
    }
    pictures.set(key, { width, height, data });
    return { key, width, height, hash: hash.toString(16), filled, varied: lightest - darkest > 40 };
  },

  /** The picture once two in a row agree: for a moment after an edit the app still shows a quick preview of it. */
  async steadyPicture(key: string): Promise<WalkPicture | null> {
    let last = walk.picture(key);
    for (let tries = 0; tries < 12; tries += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 30 + tries * 20); });
      const next = walk.picture(key);
      if (next !== null && next.hash === last?.hash) return next;
      last = next;
    }
    return last;
  },

  /** How much of two kept pictures differs by more than `tolerance`; null when their shapes differ. */
  difference(a: string, b: string, tolerance: number): WalkDifference | null {
    const one = pictures.get(a);
    const two = pictures.get(b);
    if (!one || !two || one.width !== two.width || one.height !== two.height) return null;
    let pixels = 0;
    let largest = 0;
    for (let index = 0; index < one.data.length; index += 4) {
      let most = 0;
      // A see-through pixel keeps a colour nobody sees, which a save drops: colour counts as far as it shows.
      const [shownOne, shownTwo] = [one.data[index + 3]!, two.data[index + 3]!];
      most = Math.abs(shownOne - shownTwo);
      for (let channel = 0; channel < 3; channel += 1) most = Math.max(most, Math.round(Math.abs(one.data[index + channel]! * shownOne - two.data[index + channel]! * shownTwo) / 255));
      if (most > tolerance) pixels += 1;
      largest = Math.max(largest, most);
    }
    return { pixels, share: pixels / (one.data.length / 4), largest };
  },

  /** Kept pictures outlive a reload through the walk itself. */
  exportPicture(key: string): { width: number; height: number; data: string } | null {
    const kept = pictures.get(key);
    if (!kept) return null;
    let text = '';
    for (let start = 0; start < kept.data.length; start += 0x8000) text += String.fromCharCode(...kept.data.subarray(start, start + 0x8000));
    return { width: kept.width, height: kept.height, data: btoa(text) };
  },
  importPicture(key: string, kept: { width: number; height: number; data: string }): void {
    pictures.set(key, { width: kept.width, height: kept.height, data: Uint8Array.from(atob(kept.data), (char) => char.charCodeAt(0)) });
  },
  forgetPictures(): void {
    pictures.clear();
  },

  /** The photo of this project the open tab shows, by its name: a walk's photos have names of their own. */
  projectPhoto(projectId: string): string | null {
    const name = useEditorStore.getState().document?.name;
    const project = useLibraryStore.getState().projects.find((entry) => entry.id === projectId);
    return document.querySelector('[data-tab-return-project]') ? project?.documents.find((photo) => photo.title === name)?.id ?? null : null;
  },
  /** What the save state in the status bar says. */
  isSaved(): boolean {
    return document.querySelector('[aria-label^="Document save state: Saved in"]') !== null;
  },
  projectPhotos(projectId: string): string[] {
    return (useLibraryStore.getState().projects.find((project) => project.id === projectId)?.documents ?? []).map((photo) => photo.id);
  },

  /** Photographs drawn here: soft light, edges and grain, so every tool has something to work on. */
  async drawPhotos(sizes: readonly (readonly [number, number])[]): Promise<{ name: string; type: string; bytes: string }[]> {
    const files = [];
    for (const [number, [width, height]] of sizes.entries()) {
      const canvas = new OffscreenCanvas(width, height);
      const pen = canvas.getContext('2d')!;
      const light = pen.createLinearGradient(0, 0, width, height);
      light.addColorStop(0, `hsl(${(number * 97 + 20).toString()} 45% 72%)`);
      light.addColorStop(1, `hsl(${(number * 97 + 80).toString()} 40% 32%)`);
      pen.fillStyle = light;
      pen.fillRect(0, 0, width, height);
      for (let shape = 0; shape < 60; shape += 1) {
        const part = (shape * 0.618034 + number * 0.31) % 1;
        const other = (shape * 0.754878 + number * 0.17) % 1;
        pen.fillStyle = `hsl(${(shape * 47).toString()} 60% ${(25 + part * 55).toString()}% / 0.55)`;
        pen.beginPath();
        pen.ellipse(part * width, other * height, width * (0.02 + other * 0.09), height * (0.02 + part * 0.12), shape, 0, 7);
        pen.fill();
      }
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
      files.push({ name: `walk-${(number + 1).toString()}.jpg`, type: 'image/jpeg', bytes: btoa(text) });
    }
    return files;
  },
};

export type WalkProbe = typeof walk;

declare global {
  interface Window {
    __gimpshopWalk?: WalkProbe;
  }
}

window.__gimpshopWalk = walk;
