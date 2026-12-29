import type { BrowserContext, Page } from '@playwright/test';

export const DRIVE_FAULTS = ['storage-full', 'offline', 'linked-file-missing', 'linked-file-locked', 'engine-stopped'] as const;
export type DriveFault = (typeof DRIVE_FAULTS)[number];

export const DRIVE_LIMITS = {
  'psd-memory': { module: 'src/lib/project/photoshop.ts', constant: 'MAX_PHOTOSHOP_EXPORT_WORKING_SET_BYTES' },
  'psd-output': { module: 'src/lib/project/photoshop.ts', constant: 'MAX_PHOTOSHOP_FILE_BYTES' },
  'photo-record': { module: 'src/lib/library/projectSnapshotLimits.ts', constant: 'MAX_PROJECT_SNAPSHOT_RECORD_BYTES' },
  'project-details': { module: 'src/lib/library/libraryRecordGuards.ts', constant: 'MAX_LIBRARY_PROJECT_BYTES' },
} as const satisfies Record<string, { module: string; constant: string }>;
export type DriveLimit = keyof typeof DRIVE_LIMITS;
export type DriveLimits = Readonly<Partial<Record<DriveLimit, number>>>;

export function lowerLimits(code: string, module: string, limits: DriveLimits): string {
  let next = code;
  for (const [name, bytes] of Object.entries(limits) as [DriveLimit, number][]) {
    const limit = DRIVE_LIMITS[name];
    if (limit.module !== module) continue;
    const declaration = new RegExp(`(export const ${limit.constant} = )[^;]+;`, 'u');
    if (!declaration.test(next)) throw new Error(`limit "${name}": ${limit.constant} is not declared in ${module}`);
    next = next.replace(declaration, `$1${bytes.toString()};`);
  }
  return next;
}

export async function applyLimits(context: BrowserContext, limits: DriveLimits): Promise<void> {
  const modules = new Set((Object.keys(limits) as DriveLimit[]).map((name) => DRIVE_LIMITS[name].module));
  for (const module of modules) {
    await context.route((url) => url.pathname === `/${module}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: lowerLimits(await response.text(), module, limits) });
    });
  }
}

export interface FaultPorts {
  readonly page: Page;
  readonly stopEngine: (() => Promise<void>) | null;
}

/**
 * Page side of `storage-full`: every IndexedDB write and private-file write ends the way Chrome ends one with no room.
 * The request fails after it was accepted, then its transaction aborts, both naming QuotaExceededError. Chrome's own
 * quota override (CDP `Storage.overrideQuotaForOrigin`) has no effect on IndexedDB, so the page's prototypes answer.
 */
function fillStorage(on: boolean): void {
  type Method = (...args: unknown[]) => IDBRequest;
  type Stored = { put: Method; add: Method; write: unknown; estimate: unknown };
  const w = window as Window & { __driveStorage?: Stored };
  const store = IDBObjectStore.prototype as unknown as Record<'put' | 'add', Method>;
  const stream = FileSystemWritableFileStream.prototype as unknown as { write: unknown };
  const manager = StorageManager.prototype as unknown as { estimate: unknown };
  w.__driveStorage ??= { put: store.put, add: store.add, write: stream.write, estimate: manager.estimate };
  const real = w.__driveStorage;
  const full = () => new DOMException('The current transaction exceeded its quota limitations.', 'QuotaExceededError');
  const refusing = (method: Method): Method => function refuse(this: IDBObjectStore, ...args) {
    const request = method.apply(this, args);
    request.addEventListener('success', (event) => {
      event.stopImmediatePropagation();
      const error = full();
      for (const target of [request, request.transaction!]) Object.defineProperty(target, 'error', { configurable: true, get: () => error });
      request.dispatchEvent(new Event('error', { bubbles: true, cancelable: true }));
      try { request.transaction!.abort(); } catch { /* aborted */ }
    }, { once: true });
    return request;
  };
  store.put = on ? refusing(real.put) : real.put;
  store.add = on ? refusing(real.add) : real.add;
  stream.write = on ? () => Promise.reject(full()) : real.write;
  manager.estimate = on ? () => Promise.resolve({ quota: 1_000_000, usage: 1_000_000 }) : real.estimate;
}

function breakLinkedFiles(kind: 'missing' | 'locked' | 'none'): void {
  type Patched = Window & { __driveHandleOriginals?: Record<string, unknown> };
  const w = window as Patched;
  const file = FileSystemFileHandle.prototype as unknown as Record<string, unknown>;
  const base = FileSystemHandle.prototype as unknown as Record<string, unknown>;
  w.__driveHandleOriginals ??= { getFile: file.getFile, queryPermission: base.queryPermission, requestPermission: base.requestPermission };
  const set = (owner: Record<string, unknown>, name: string, value: unknown) => {
    if (value === undefined) delete owner[name];
    else Object.defineProperty(owner, name, { configurable: true, writable: true, value });
  };
  set(file, 'getFile', w.__driveHandleOriginals.getFile);
  set(base, 'queryPermission', w.__driveHandleOriginals.queryPermission);
  set(base, 'requestPermission', w.__driveHandleOriginals.requestPermission);
  if (kind === 'missing') {
    set(file, 'getFile', () => Promise.reject(new DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError')));
  } else if (kind === 'locked') {
    set(file, 'getFile', () => Promise.reject(new DOMException('The request is not allowed by the user agent or the platform in the current context.', 'NotAllowedError')));
    set(base, 'queryPermission', () => Promise.resolve('prompt'));
    set(base, 'requestPermission', () => Promise.resolve('denied'));
  }
}

export class DriveFaults {
  constructor(private readonly ports: FaultPorts) {}

  async set(fault: DriveFault, on: boolean): Promise<void> {
    const { page } = this.ports;
    switch (fault) {
      case 'offline':
        await page.context().setOffline(on);
        return;
      case 'storage-full':
        await page.evaluate(fillStorage, on);
        return;
      case 'linked-file-missing':
        await page.evaluate(breakLinkedFiles, on ? 'missing' as const : 'none' as const);
        return;
      case 'linked-file-locked':
        await page.evaluate(breakLinkedFiles, on ? 'locked' as const : 'none' as const);
        return;
      case 'engine-stopped':
        if (!on) throw new Error('a stopped engine stays stopped for the take');
        if (!this.ports.stopEngine) throw new Error('this take started no engine: add "engine": "stand-in" to the scenario');
        await this.ports.stopEngine();
    }
  }
}

export async function answerPickers(arg: { readonly folder: string; readonly files: readonly { readonly name: string; readonly bytes: string }[] }): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(arg.folder, { create: true });
  const handles: FileSystemFileHandle[] = [];
  for (const file of arg.files) {
    const handle = await folder.getFileHandle(file.name, { create: true });
    const writable = await handle.createWritable!();
    await writable.write(Uint8Array.from(atob(file.bytes), (char) => char.charCodeAt(0)));
    await writable.close();
    handles.push(handle);
  }
  const proto = FileSystemHandle.prototype as unknown as Record<string, unknown>;
  for (const name of ['queryPermission', 'requestPermission']) {
    if (typeof proto[name] !== 'function') Object.defineProperty(proto, name, { configurable: true, writable: true, value: () => Promise.resolve('granted') });
  }
  Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: () => Promise.resolve(folder) });
  Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: () => Promise.resolve(handles) });
}

export interface ProbeMessage {
  readonly role: string;
  readonly text: string;
  readonly box: readonly [x: number, y: number, width: number, height: number];
  readonly inView: boolean;
  readonly coveredBy: string | null;
  readonly clipped: boolean;
}

export interface ProbeReport {
  readonly focus: { readonly role: string; readonly name: string; readonly inView: boolean } | null;
  readonly messages: readonly ProbeMessage[];
  readonly dialogs: readonly string[];
  readonly announced: readonly { readonly politeness: string; readonly text: string }[];
}

type AnnouncedWindow = Window & { __driveAnnounced?: { politeness: string; text: string }[] };

export function watchAnnouncements(): void {
  const w = window as AnnouncedWindow;
  if (w.__driveAnnounced) return;
  const log: { politeness: string; text: string }[] = [];
  w.__driveAnnounced = log;
  const selector = '[aria-live], [role="alert"], [role="status"], [role="log"]';
  const said = new WeakMap<Element, string>();
  const politenessOf = (el: Element) => el.getAttribute('aria-live') ?? (el.getAttribute('role') === 'alert' ? 'assertive' : 'polite');
  const read = (el: Element) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
  const pending = new Set<Element>();
  const flush = () => {
    for (const el of pending) {
      const politeness = politenessOf(el);
      const text = read(el);
      if (politeness === 'off' || !el.isConnected || text === said.get(el)) continue;
      said.set(el, text);
      if (text !== '') log.push({ politeness, text: text.slice(0, 400) });
    }
    pending.clear();
  };
  new MutationObserver((records) => {
    if (pending.size === 0) setTimeout(flush, 0);
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const region = target?.closest(selector);
      if (region) pending.add(region);
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(selector)) pending.add(node);
        for (const inner of node.querySelectorAll(selector)) pending.add(inner);
      }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

export function probePage(): ProbeReport {
  const name = (el: Element): string => {
    const labelled = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/u).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    return (el.getAttribute('aria-label') ?? (labelled || el.textContent || el.getAttribute('title') || '')).replace(/\s+/gu, ' ').trim().slice(0, 120);
  };
  const role = (el: Element): string => el.getAttribute('role') ?? el.tagName.toLowerCase();
  const inView = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || box.left < 0 || box.top < 0 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) return false;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const clip = parent.getBoundingClientRect();
      if (box.top < clip.top - 1 || box.bottom > clip.bottom + 1 || box.left < clip.left - 1 || box.right > clip.right + 1) return false;
    }
    return true;
  };
  const messages: ProbeMessage[] = [];
  for (const el of document.querySelectorAll('[role="alert"], [role="status"], [data-notification-tone]')) {
    const text = (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
    const box = el.getBoundingClientRect();
    if (text === '' || box.width <= 1 || box.height <= 1) continue;
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const covered = top && !el.contains(top) && !top.contains(el) ? `${role(top)} "${name(top).slice(0, 60)}"` : null;
    const cut = [el, ...el.querySelectorAll('*')].some((part) => {
      const style = getComputedStyle(part);
      return (style.overflowX !== 'visible' && part.scrollWidth > part.clientWidth + 1) || (style.overflowY === 'hidden' && part.scrollHeight > part.clientHeight + 1);
    });
    messages.push({ role: role(el), text: text.slice(0, 400), box: [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)], inView: inView(el), coveredBy: covered, clipped: cut });
  }
  const active = document.activeElement;
  const w = window as AnnouncedWindow;
  return {
    focus: active && active !== document.body ? { role: role(active), name: name(active), inView: inView(active) } : null,
    messages,
    dialogs: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => `${role(el)} "${name(el)}"`),
    announced: (w.__driveAnnounced ?? []).splice(0),
  };
}
