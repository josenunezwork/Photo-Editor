/**
 * Runs inside the headless page served by the worktree's Vite dev server and drives the editor's
 * own open path the way File > Open and a canvas drop route a file: Photoshop candidates through
 * the lazy PSD loader, everything `isSupportedImageFile` admits through `openImageFile`. Returns
 * the decoded pixels and, for layered files, the layer count; it judges nothing. Must stay
 * self-contained: Playwright serialises this function into the page.
 */

export interface FormatsHarnessInput {
  readonly name: string;
  readonly type: string;
  readonly b64: string;
}

export interface FormatsHarnessResult {
  readonly routed: 'photoshop' | 'image' | 'rejected';
  readonly error?: string;
  readonly width?: number;
  readonly height?: number;
  readonly layers?: number;
  /** Straight RGBA8, base64. */
  readonly pixels?: string;
  /** PNG export of the opened pixels, opened again through the same path. */
  readonly roundTrip?: { readonly width: number; readonly height: number; readonly pixels: string } | { readonly error: string };
}

export const FORMATS_HARNESS_MODULES = [
  '/src/lib/image/open.ts',
  '/src/lib/image/imageFileSupport.ts',
  '/src/lib/project/photoshopLoader.ts',
  '/src/lib/export/pngWriter.ts',
] as const;

export async function formatsHarnessRun(input: FormatsHarnessInput): Promise<FormatsHarnessResult> {
  const load = <T>(path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<T>;
  const open = await load<typeof import('@/lib/image/open')>('/src/lib/image/open.ts');
  const support = await load<typeof import('@/lib/image/imageFileSupport')>('/src/lib/image/imageFileSupport.ts');
  const psdLoader = await load<typeof import('@/lib/project/photoshopLoader')>('/src/lib/project/photoshopLoader.ts');
  const png = await load<typeof import('@/lib/export/pngWriter')>('/src/lib/export/pngWriter.ts');

  const toB64 = (bytes: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0]!;
  const readPixels = (source: TexImageSource, width: number, height: number): Uint8Array => {
    if (source instanceof ImageData) return new Uint8Array(source.data.buffer.slice(0));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { colorSpace: 'srgb' })!;
    context.drawImage(source as CanvasImageSource, 0, 0, width, height);
    return new Uint8Array(context.getImageData(0, 0, width, height, { colorSpace: 'srgb' }).data.buffer);
  };
  const isPhotoshop = (file: File): boolean => {
    const lower = file.name.toLowerCase();
    return lower.endsWith('.psd') || lower.endsWith('.psb') || file.type.toLowerCase() === 'image/vnd.adobe.photoshop';
  };
  const openRaster = async (file: File): Promise<{ width: number; height: number; data: Uint8Array }> => {
    const opened = await open.openImageFile(file);
    return { width: opened.width, height: opened.height, data: readPixels(opened.bitmap, opened.width, opened.height) };
  };

  const file = new File([fromB64(input.b64)], input.name, { type: input.type });
  try {
    if (isPhotoshop(file)) {
      const psd = await psdLoader.loadPhotoshop();
      const parsed = await psd.parsePhotoshopFile(file);
      const composite = parsed.compositeAsset;
      const layers = parsed.document.layers.filter(layer => layer.type !== 'group').length;
      if (!composite) return { routed: 'photoshop', width: parsed.document.width, height: parsed.document.height, layers };
      return { routed: 'photoshop', width: composite.width, height: composite.height, layers, pixels: toB64(composite.data) };
    }
    if (!support.isSupportedImageFile(file)) return { routed: 'rejected' };
    const first = await openRaster(file);
    let roundTrip: FormatsHarnessResult['roundTrip'];
    try {
      const bytes = png.encodeRgba8Png({ width: first.width, height: first.height, data: first.data });
      const again = await openRaster(new File([bytes], 'round-trip.png', { type: 'image/png' }));
      roundTrip = { width: again.width, height: again.height, pixels: toB64(again.data) };
    } catch (error) {
      roundTrip = { error: message(error) };
    }
    return { routed: 'image', width: first.width, height: first.height, pixels: toB64(first.data), roundTrip };
  } catch (error) {
    return { routed: isPhotoshop(file) ? 'photoshop' : 'image', error: message(error) };
  }
}
