/**
 * Runs inside the headless page served by the worktree's Vite dev server. It drives the editor's own
 * modules — the project folder import (`isIngestableFileName`, `ingestFilesToProject`), the open path
 * for a project photo, and the project batch export (`exportConfiguredProjectPhotoDetailed`) — and
 * returns what they produced. It decodes nothing itself. Must stay self-contained: Playwright
 * serialises this function into the page.
 */

export type Surface = 'handle' | 'snapshot';

export interface HarnessInput {
  readonly name: string;
  readonly b64: string;
  readonly surface: Surface;
}

export interface HarnessPixels {
  readonly width: number;
  readonly height: number;
  readonly b64: string;
  /** Set when only the top-left crop was returned: the image's real size. */
  readonly fullWidth?: number;
  readonly fullHeight?: number;
}


export interface HarnessResult {
  readonly ingestable: boolean;
  readonly added?: boolean;
  readonly skipReason?: string;
  readonly error?: string;
  readonly refWidth?: number;
  readonly refHeight?: number;
  readonly refKind?: string;
  readonly layerCount?: number;
  readonly pixels?: HarnessPixels;
  readonly openError?: string;
  readonly exports?: readonly { readonly format: 'png' | 'jpeg'; readonly b64?: string; readonly error?: string }[];
}

export const HARNESS_MODULES = [
  '/src/lib/library/bulkIngest.ts',
  '/src/lib/library/projectDocuments.ts',
  '/src/lib/image/open.ts',
  '/src/engine/readExportBitmapPixels.ts',
  '/src/lib/library/batchExportSettings.ts',
  '/src/ui/projects/batch-export-review-lazy/convertBatchExportFile.ts',
] as const;

export async function harnessWarm(modules: readonly string[]): Promise<number> {
  for (const m of modules) await ((0, eval)(`import(${JSON.stringify(m)})`) as Promise<unknown>);
  return modules.length;
}

export async function harnessRun(input: HarnessInput): Promise<HarnessResult> {
  const load = <T>(path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<T>;
  const bulk = await load<typeof import('@/lib/library/bulkIngest')>('/src/lib/library/bulkIngest.ts');
  const docs = await load<typeof import('@/lib/library/projectDocuments')>('/src/lib/library/projectDocuments.ts');
  const open = await load<typeof import('@/lib/image/open')>('/src/lib/image/open.ts');
  const readback = await load<typeof import('@/engine/readExportBitmapPixels')>('/src/engine/readExportBitmapPixels.ts');
  const settingsModule = await load<typeof import('@/lib/library/batchExportSettings')>('/src/lib/library/batchExportSettings.ts');
  const convert = await load<typeof import('@/ui/projects/batch-export-review-lazy/convertBatchExportFile')>('/src/ui/projects/batch-export-review-lazy/convertBatchExportFile.ts');

  const toB64 = (bytes: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const bytes = Uint8Array.from(atob(input.b64), (c) => c.charCodeAt(0));
  const ext = input.name.toLowerCase().replace(/^.*\./, '');
  // The MIME type Chromium's folder picker reports for each extension.
  const mime: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', avif: 'image/avif', psd: 'image/vnd.adobe.photoshop',
    jxl: 'image/jxl',
  };
  const file = new File([bytes], input.name, { type: mime[ext] ?? '' });

  if (!bulk.isIngestableFileName(input.name)) return { ingestable: false };

  const refs: import('@/lib/library/types').LibraryDocumentRef[] = [];
  const handle = {
    kind: 'file', name: input.name,
    getFile: async () => file,
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    isSameEntry: async () => false,
  } as unknown as FileSystemFileHandle;
  let summary: Awaited<ReturnType<typeof bulk.ingestFilesToProject>>;
  try {
    summary = await bulk.ingestFilesToProject(
      [input.surface === 'handle' ? { file, handle } : { file }],
      'compat-bench-project',
      {
        addDocumentToProject: async (_id, ref) => { refs.push(ref); },
        addDocumentsToProject: async (_id, list) => { refs.push(...list); },
        readProjectDocuments: async () => [],
        readConcurrency: 1,
      },
    );
  } catch (e) {
    return { ingestable: true, added: false, error: message(e) };
  }
  const ref = refs[0];
  if (!ref) {
    const reason = summary.skipped[0]?.reason;
    return { ingestable: true, added: false, ...(reason ? { skipReason: String(reason) } : {}) };
  }

  const base = { ingestable: true, added: true, refWidth: ref.width, refHeight: ref.height, refKind: ref.source.kind, layerCount: ref.layerCount };
  let pixels = undefined as HarnessPixels | undefined;
  let openError = undefined as string | undefined;
  let layerCount = ref.layerCount;
  try {
    let buffer = null as { width: number; height: number; data: Uint8Array | Uint8ClampedArray } | null;
    if (ref.source.kind === 'snapshot') {
      const snap = await docs.loadProjectDocumentSnapshot(ref.source.tileDocumentId);
      if (!snap) throw new Error('snapshot missing');
      buffer = snap.composite;
      layerCount = snap.document.layers.filter((layer) => layer.type !== 'group').length;
    } else {
      const layered = await bulk.readLinkedLayeredFileComposite(file);
      if (layered === null) throw new Error('layered file has no composite');
      if (layered) buffer = layered;
      else {
        const opened = await open.openImageFile(file);
        if (opened.pixels) buffer = opened.pixels;
        else if (typeof ImageBitmap !== 'undefined' && opened.bitmap instanceof ImageBitmap) {
          buffer = readback.readExportBitmapPixels(opened.bitmap);
          opened.bitmap.close();
        } else {
          const canvas = document.createElement('canvas');
          canvas.width = opened.width;
          canvas.height = opened.height;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(opened.bitmap as CanvasImageSource, 0, 0);
          const data = ctx.getImageData(0, 0, opened.width, opened.height).data;
          buffer = { width: opened.width, height: opened.height, data };
        }
      }
    }
    // Images above 16 MP come back as a top-left 512x512 crop plus their real size, so the bench never
    // ships hundreds of MB through page.evaluate (the corpus's 96 MP file keeps its chart top-left).
    const cropAbove = 16_000_000;
    const crop = 512;
    if (buffer && buffer.width * buffer.height > cropAbove) {
      const cw = Math.min(crop, buffer.width);
      const ch = Math.min(crop, buffer.height);
      const out = new Uint8Array(cw * ch * 4);
      for (let y = 0; y < ch; y += 1) out.set(buffer.data.subarray(y * buffer.width * 4, (y * buffer.width + cw) * 4), y * cw * 4);
      pixels = { width: cw, height: ch, b64: toB64(out), fullWidth: buffer.width, fullHeight: buffer.height };
    } else if (buffer) pixels = { width: buffer.width, height: buffer.height, b64: toB64(new Uint8Array(buffer.data.buffer, buffer.data.byteOffset, buffer.data.byteLength)) };
  } catch (e) {
    openError = message(e);
  }

  const exports: { format: 'png' | 'jpeg'; b64?: string; error?: string }[] = [];
  for (const format of ['png', 'jpeg'] as const) {
    try {
      const settings = { ...settingsModule.DEFAULT_BATCH_EXPORT_SETTINGS, format, quality: 90 };
      const out = await convert.exportConfiguredProjectPhotoDetailed(ref, 'compat.' + (format === 'png' ? 'png' : 'jpg'), settings, async () => (ref.source.kind === 'handle' ? file : null));
      if (!out) exports.push({ format, error: 'export returned nothing' });
      else exports.push({ format, b64: toB64(new Uint8Array(await out.file.arrayBuffer())) });
    } catch (e) {
      exports.push({ format, error: message(e) });
    }
  }
  return { ...base, layerCount, ...(pixels ? { pixels } : {}), ...(openError ? { openError } : {}), exports };
}
