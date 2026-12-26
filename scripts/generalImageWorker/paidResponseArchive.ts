import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels, GeneralImageServiceRequest, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { readGeminiJpegGeometry } from './geminiJpegDecode';
import type { GeneralImageImageService } from './mixedBackend';

interface ArchivedImage {
  readonly nonOpaquePixels: number | null;
  readonly minAlpha: number | null;
  readonly file: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly format: 'png' | 'jpeg' | 'webp' | 'unknown';
  readonly width: number | null;
  readonly height: number | null;
}
interface Archive {
  readonly directory: string;
  readonly provider: string;
  readonly taskSha256: string;
  readonly images: ArchivedImage[];
  readonly inputs: ArchivedImage[];
  responses: number;
  invalidImages: number;
}
const context = new AsyncLocalStorage<Archive>();
const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function developmentPath(path: string): string {
  if (!isAbsolute(path) || /holdout|heldout|held[-_]out/i.test(path)) throw new Error('Paid image capture requires an absolute development archive path.');
  return path;
}

function imageMetadata(bytes: Buffer): Pick<ArchivedImage, 'format' | 'width' | 'height'> {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return { format: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const geometry = readGeminiJpegGeometry(bytes);
    return { format: 'jpeg', width: geometry?.width ?? null, height: geometry?.height ?? null };
  }
  if (bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    const kind = bytes.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { format: 'webp', width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    if (kind === 'VP8 ' && bytes.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))) {
      return { format: 'webp', width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21);
      return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return { format: 'webp', width: null, height: null };
  }
  return { format: 'unknown', width: null, height: null };
}

async function alphaMetadata(bytes: Buffer, metadata: Pick<ArchivedImage, 'format' | 'width' | 'height'>): Promise<Pick<ArchivedImage, 'nonOpaquePixels' | 'minAlpha'>> {
  if (metadata.format === 'jpeg' && metadata.width && metadata.height) return { nonOpaquePixels: 0, minAlpha: 255 };
  // Retain malformed or unusually large images without risking the archive on an optional diagnostic decode.
  if (metadata.format === 'png' && metadata.width && metadata.height && metadata.width * metadata.height <= 16_777_216) {
    try {
      const { data } = await decodePngPixels(bytes);
      let nonOpaquePixels = 0, minAlpha = 255;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i]! < 255) nonOpaquePixels++;
        minAlpha = Math.min(minAlpha, data[i]!);
      }
      return { nonOpaquePixels, minAlpha };
    } catch { /* Raw bytes remain archived even when diagnostic decoding fails. */ }
  }
  return { nonOpaquePixels: null, minAlpha: null };
}

async function receipt(archive: Archive, outcome: 'pending' | 'success' | 'failure'): Promise<void> {
  // Explicit fields exclude model text, prompts, headers and credentials from this diagnostic archive.
  await writeFile(join(archive.directory, 'receipt.json'), JSON.stringify({
    schema: 1, provider: archive.provider, taskSha256: archive.taskSha256, outcome,
    responses: archive.responses, invalidImages: archive.invalidImages, images: archive.images, inputs: archive.inputs,
  }, null, 2) + '\n', { mode: 0o600 });
}

/** Archive only image fields, never the multipart text fields or JSON instruction text. */
export async function archivePaidProviderInputs(body: FormData | string): Promise<void> {
  const archive = context.getStore();
  if (!archive) return;
  const images: Buffer[] = [];
  if (typeof body === 'string') {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed) && Array.isArray(parsed.input)) for (const part of parsed.input) {
      if (isRecord(part) && part.type === 'image' && typeof part.data === 'string') images.push(Buffer.from(part.data, 'base64'));
    }
  } else {
    for (const file of [...body.getAll('image[]'), ...body.getAll('mask')]) {
      if (file instanceof Blob) images.push(Buffer.from(await file.arrayBuffer()));
    }
  }
  for (const bytes of images) {
    const metadata = imageMetadata(bytes);
    const file = `input-${archive.inputs.length}.${metadata.format === 'unknown' ? 'bin' : metadata.format}`;
    await writeFile(join(archive.directory, file), bytes, { flag: 'wx', mode: 0o600 });
    archive.inputs.push({ file, ...metadata, ...await alphaMetadata(bytes, metadata), sha256: sha256(bytes), bytes: bytes.length });
  }
  await receipt(archive, 'pending');
}

/** Retain encoded images before geometry, decoding or registration can discard a paid return. */
export async function archivePaidProviderResponse(payload: unknown): Promise<void> {
  const archive = context.getStore();
  if (!archive) return;
  const ordinal = archive.responses++;
  const encoded: unknown[] = [];
  if (isRecord(payload)) {
    if (archive.provider === 'openai') {
      if (Array.isArray(payload.data)) for (const item of payload.data) if (isRecord(item)) encoded.push(item.b64_json);
      if (payload.type === 'image_edit.partial_image' || payload.type === 'image_edit.completed') encoded.push(payload.b64_json);
    } else {
      const parts = Array.isArray(payload.outputs) ? [...payload.outputs] : [];
      if (Array.isArray(payload.steps)) for (const step of payload.steps) {
        if (isRecord(step) && Array.isArray(step.content)) parts.push(...step.content);
      }
      for (const part of parts) if (isRecord(part) && part.type === 'image') encoded.push(part.data);
    }
  }
  for (const [index, value] of encoded.entries()) {
    if (typeof value !== 'string' || !value.length || value.length > GENERAL_IMAGE_MAX_WIRE_BYTES
      || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) { archive.invalidImages++; continue; }
    const bytes = Buffer.from(value, 'base64');
    if (bytes.toString('base64') !== value) { archive.invalidImages++; continue; }
    const metadata = imageMetadata(bytes);
    const file = `response-${ordinal}-${index}.${metadata.format === 'unknown' ? 'bin' : metadata.format}`;
    await writeFile(join(archive.directory, file), bytes, { flag: 'wx', mode: 0o600 });
    archive.images.push({ file, ...metadata, ...await alphaMetadata(bytes, metadata), sha256: sha256(bytes), bytes: bytes.length });
  }
  await receipt(archive, 'pending');
}

/**
 * Development-only diagnostics for the call archived in this async context: the planes the paid composition checked
 * (copied at once, because the composition zeroes its frame) and every check's measurement, filed beside the raw
 * response so a rejection can be replayed at $0. Null outside an archive, so ordinary services do no work and no I/O.
 * Take it before entering a compute-pool slot: the slot may run the operation in another async context.
 */
export interface PaidCarrierDiagnostics {
  plane(name: string, width: number, height: number, rgba: Uint8Array): void;
  checks(record: Readonly<Record<string, unknown>>): void;
  /** Waits for queued writes; a disk error is reported once and never replaces the call's own outcome. */
  flush(): Promise<void>;
}
export function paidCarrierDiagnostics(): PaidCarrierDiagnostics | null {
  const archive = context.getStore();
  if (!archive) return null;
  const writes: Promise<void>[] = [];
  let checkFiles = 0;
  const safeName = (name: string) => name.replace(/[^a-z0-9-]/gi, '-').slice(0, 48);
  return {
    plane(name, width, height, rgba) {
      if (rgba.length !== width * height * 4) return;
      const bytes = encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(rgba) });
      writes.push(writeFile(join(archive.directory, `plane-${safeName(name)}.png`), bytes, { mode: 0o600 }));
    },
    checks(record) {
      writes.push(writeFile(join(archive.directory, `checks-${checkFiles++}.json`), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 }));
    },
    async flush() {
      const settled = await Promise.allSettled(writes.splice(0));
      if (settled.some(entry => entry.status === 'rejected')) console.warn('[eval] Paid carrier diagnostics write failed.');
    },
  };
}

/**
 * The request side of a replay cassette: the native photo, mask and soft zone the composition read, plus the fields
 * that steer it (prompt, patch kind, crop scope, cited boxes). The prompt is the engine's own instruction and is needed
 * to replay detail restoration; it is filed here only, never in receipt.json, and credentials or provider text never
 * reach this file. A write failure is reported once and never blocks the paid call.
 */
export const PAID_REPLAY_REQUEST_FILE = 'replay-request.json';
async function writePlane(directory: string, file: string, pixels: GeneralImagePixels | null | undefined): Promise<string | null> {
  if (!pixels) return null;
  const rgba = decodeGeneralImagePixels(pixels);
  if (!rgba) return null;
  await writeFile(join(directory, file), encodeRgba8PngFastBytes({ width: pixels.width, height: pixels.height, data: rgba }), { mode: 0o600 });
  rgba.fill(0);
  return file;
}
type ReplayRequest = Pick<GeneralImageServiceRequest, 'taskId' | 'source' | 'mask' | 'prompt' | 'softZone' | 'pasteZone' | 'patchKind' | 'cropOnly' | 'targetRects'>;
async function archiveReplayRequest(directory: string, request: ReplayRequest): Promise<void> {
  try {
    const record = {
      schema: 1,
      width: request.source.width, height: request.source.height,
      source: await writePlane(directory, 'replay-source.png', request.source),
      mask: await writePlane(directory, 'replay-mask.png', request.mask),
      softZone: await writePlane(directory, 'replay-soft-zone.png', request.softZone),
      ...(request.pasteZone ? { pasteZone: request.pasteZone } : {}),
      prompt: request.prompt, patchKind: request.patchKind ?? null, cropOnly: request.cropOnly === true,
      targetRects: request.targetRects ?? null,
    };
    await writeFile(join(directory, PAID_REPLAY_REQUEST_FILE), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  } catch { console.warn('[eval] Paid replay request write failed.'); }
}
/** The settled output and its wire measurements, so a replay can diff pixels against what the call returned. */
async function archiveReplayResults(directory: string, results: readonly GeneralImageServiceResult[]): Promise<void> {
  try {
    const rows = [];
    for (const [index, result] of results.entries()) {
      rows.push({ pixels: await writePlane(directory, `replay-result-${String(index)}.png`, result.pixels), measurements: result.measurements });
    }
    await writeFile(join(directory, 'replay-result.json'), JSON.stringify({ schema: 1, results: rows }, null, 2) + '\n', { mode: 0o600 });
  } catch { console.warn('[eval] Paid replay result write failed.'); }
}

/** Only evaluator-launched development workers opt in; ordinary services perform no archive I/O. */
export function withPaidResponseArchive(service: GeneralImageImageService, root: string | undefined, provider: string): GeneralImageImageService {
  if (!root) return service;
  developmentPath(root);
  const run = async <T>(request: ReplayRequest, dispatch: () => Promise<T>): Promise<T> => {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const directory = await mkdtemp(join(developmentPath(await realpath(root)), 'call-'));
    const archive: Archive = { directory, provider, taskSha256: sha256(request.taskId), images: [], inputs: [], responses: 0, invalidImages: 0 };
    await receipt(archive, 'pending');
    await archiveReplayRequest(directory, request);
    return context.run(archive, async () => {
      try {
        const result = await dispatch();
        await archiveReplayResults(directory, (Array.isArray(result) ? result : [result]) as readonly GeneralImageServiceResult[]);
        // The images and pending receipt are durable before decoding. A final status write cannot erase billing evidence.
        await receipt(archive, 'success').catch(() => { console.warn('[eval] Paid image archive final status write failed.'); });
        return result;
      } catch (error) {
        // A disk error must not replace the adapter's settlement evidence after a paid failure.
        await receipt(archive, 'failure').catch(() => undefined);
        throw error;
      }
    });
  };
  return {
    ...service,
    imageEdit: (request, signal, onPartial) => run(request, () => service.imageEdit(request, signal, onPartial)),
    ...(service.directPicture ? { directPicture: (request, signal) => run({ taskId: request.taskId, source: request.source, mask: request.mark, prompt: request.words }, () => service.directPicture!(request, signal)) } satisfies Pick<GeneralImageImageService, 'directPicture'> : {}),
    ...(service.imageEditMany ? { imageEditMany: (request, count, signal, onPartial) => run(request, () => service.imageEditMany!(request, count, signal, onPartial)) } satisfies Pick<GeneralImageImageService, 'imageEditMany'> : {}),
    ...(service.imageEditWithOriginalReference ? { imageEditWithOriginalReference: (request, signal, reference) => run(request, () => service.imageEditWithOriginalReference!(request, signal, reference)) } satisfies Pick<GeneralImageImageService, 'imageEditWithOriginalReference'> : {}),
  };
}
