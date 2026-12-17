/**
 * Planner request size, by section, at $0: rebuilds the first plan turn of each banked capture (`rebuildFirstTurn`, the
 * same rebuild `plannerReplay.ts` sends) and measures what `projectAgyRequest` would put on the agy wire, without a call.
 *
 *   npx vite-node scripts/engine-eval/plannerRequestSize.ts -- --bank <capture bank> [--limit 19] [--json]
 *
 * Sections: the system append, the parameter declarations, the schema lead (schema JSON), the plan metadata (split by
 * top-level key), the instructions, each preview's metadata and image (bytes, pixel size, estimated tokens), and the
 * per-turn tail. Token estimates: text bytes / 4; an image as Gemini counts it (258 per 768 px tile, 258 when both
 * sides are <= 384) and as Claude counts it (width x height / 750). Also reported: the bytes-identical text prefix
 * shared by every rebuilt request (what a provider prompt cache can reuse across tasks), and repeated sentences
 * (the same >= 40-byte sentence in two text sections).
 *
 * Prints counts only; goals, nouns and pixels never leave the process.
 */
import { Buffer } from 'node:buffer';
import { parseArgs } from 'node:util';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { isEntryModule } from '../lib/isEntryModule';
import { projectAgyRequest, type AgyCliProjectedRequest } from '../generalImageWorker/agyCliProtocol';
import { prepareGeneralImageModelContract } from '../generalImageWorker/modelContract';
import { readManifest, rebuildFirstTurn } from './plannerReplay';

const HELD_OUT = /hold[-_]?out|held[-_]?out/iu;

export interface ImageSize { readonly width: number; readonly height: number }

/** Reads width and height from PNG (IHDR) or JPEG (SOFn) bytes; null for anything else. */
export function imagePixelSize(base64: string): ImageSize | null {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    }
    at += 2 + length;
  }
  return null;
}

export const geminiImageTokens = ({ width, height }: ImageSize): number =>
  width <= 384 && height <= 384 ? 258 : Math.ceil(width / 768) * Math.ceil(height / 768) * 258;
export const claudeImageTokens = ({ width, height }: ImageSize): number => Math.ceil(width * height / 750);
export const textTokens = (bytes: number): number => Math.ceil(bytes / 4);

export type SectionName = 'systemAppend' | 'declarations' | 'schemaLead' | 'metadata' | 'instructions' | 'previewMetadata' | 'turnTail' | 'other';

export interface RequestSize {
  readonly sections: Readonly<Record<SectionName, number>>;
  /** Plan metadata bytes by top-level key (JSON `"key":value,` share). */
  readonly metadataKeys: Readonly<Record<string, number>>;
  /** Schema JSON bytes by top-level `properties` key, plus `$other`. */
  readonly textBytes: number;
  readonly images: readonly (ImageSize & { readonly mimeType: string; readonly base64Bytes: number })[];
  readonly geminiTokens: number;
  readonly claudeTokens: number;
  /** Every text the model reads, in send order (system append first): the cache prefix is measured over this. */
  readonly textStream: string;
  /** Bytes of sentences (>= 40 bytes) that occur in more than one text section, counted once per extra occurrence. */
  readonly repeatedBytes: number;
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/u).map(piece => piece.trim()).filter(piece => Buffer.byteLength(piece) >= 40);
}

/** Measures one projected request; `request` names which text block is which section. */
export function measureProjectedRequest(request: GeneralImageModelRequest, projected: AgyCliProjectedRequest = projectAgyRequest(request)): RequestSize {
  const contract = prepareGeneralImageModelContract(request, true);
  const sections: Record<SectionName, number> = {
    systemAppend: Buffer.byteLength(projected.systemAppend), declarations: 0, schemaLead: 0, metadata: 0, instructions: 0,
    previewMetadata: 0, turnTail: 0, other: 0,
  };
  const previewMeta = new Set(contract.previews.map(preview => preview.metadata));
  const images: RequestSize['images'][number][] = [];
  const texts: string[] = [projected.systemAppend];
  for (const block of projected.promptBlocks) {
    if (block.type === 'image') {
      const size = imagePixelSize(block.data) ?? { width: 0, height: 0 };
      images.push({ ...size, mimeType: block.mimeType, base64Bytes: block.data.length });
      continue;
    }
    texts.push(block.text);
    const bytes = Buffer.byteLength(block.text);
    const section: SectionName = block.text === projected.schemaLead ? 'schemaLead'
      : contract.declarations !== undefined && block.text === contract.declarations ? 'declarations'
        : block.text === contract.metadata ? 'metadata'
          : block.text === contract.instructions ? 'instructions'
            : previewMeta.has(block.text) ? 'previewMetadata'
              : block.text === contract.turnMetadata || block.text === contract.turnGuidance ? 'turnTail'
                : 'other';
    sections[section] += bytes;
  }
  const metadataKeys: Record<string, number> = {};
  try {
    const parsed = JSON.parse(contract.metadata) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) metadataKeys[key] = Buffer.byteLength(JSON.stringify({ [key]: value })) - 2;
  } catch { /* Not JSON: no key split. */ }
  const seen = new Map<string, number>();
  let repeatedBytes = 0;
  texts.forEach((text, index) => {
    for (const sentence of new Set(sentences(text))) {
      const first = seen.get(sentence);
      if (first === undefined) seen.set(sentence, index);
      else if (first !== index) repeatedBytes += Buffer.byteLength(sentence);
    }
  });
  const textBytes = Object.values(sections).reduce((sum, value) => sum + value, 0);
  return {
    sections, metadataKeys, textBytes, images,
    geminiTokens: textTokens(textBytes) + images.reduce((sum, image) => sum + geminiImageTokens(image), 0),
    claudeTokens: textTokens(textBytes) + images.reduce((sum, image) => sum + claudeImageTokens(image), 0),
    textStream: texts.join('\u0000'),
    repeatedBytes,
  };
}

/** Length in bytes of the text every stream starts with (the cross-task cacheable prefix). */
export function sharedPrefixBytes(streams: readonly string[]): number {
  if (streams.length === 0) return 0;
  let length = streams[0]!.length;
  for (const stream of streams.slice(1)) {
    let at = 0;
    while (at < length && at < stream.length && stream.charCodeAt(at) === streams[0]!.charCodeAt(at)) at += 1;
    length = at;
  }
  return Buffer.byteLength(streams[0]!.slice(0, length));
}

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

export interface BankSizeSummary {
  readonly captures: number;
  readonly unrebuildable: number;
  readonly median: Readonly<Record<string, number>>;
  readonly metadataKeysMedian: Readonly<Record<string, number>>;
  readonly imageSizes: readonly string[];
  readonly sharedPrefixBytes: number;
}

export function summarizeSizes(sizes: readonly RequestSize[], unrebuildable = 0): BankSizeSummary {
  const sectionNames = Object.keys(sizes[0]?.sections ?? {}) as SectionName[];
  const medianOf = (pick: (size: RequestSize) => number) => median(sizes.map(pick));
  const keys = new Set(sizes.flatMap(size => Object.keys(size.metadataKeys)));
  return {
    captures: sizes.length,
    unrebuildable,
    median: {
      ...Object.fromEntries(sectionNames.map(name => [name, medianOf(size => size.sections[name])])),
      textBytes: medianOf(size => size.textBytes),
      imageBase64Bytes: medianOf(size => size.images.reduce((sum, image) => sum + image.base64Bytes, 0)),
      images: medianOf(size => size.images.length),
      geminiTokens: medianOf(size => size.geminiTokens),
      claudeTokens: medianOf(size => size.claudeTokens),
      repeatedBytes: medianOf(size => size.repeatedBytes),
    },
    metadataKeysMedian: Object.fromEntries([...keys].map(key => [key, medianOf(size => size.metadataKeys[key] ?? 0)])),
    imageSizes: [...new Set(sizes.flatMap(size => size.images.map(image => `${image.mimeType.slice(6)} ${image.width}x${image.height}`)))].sort(),
    sharedPrefixBytes: sharedPrefixBytes(sizes.map(size => size.textStream)),
  };
}

/** Rebuilds and measures every development capture in `bank` (first plan turn only). */
export async function measureBank(bank: string, limit = Number.POSITIVE_INFINITY, variant: (request: GeneralImageModelRequest) => GeneralImageModelRequest = request => request): Promise<{ summary: BankSizeSummary; sizes: readonly RequestSize[] }> {
  if (HELD_OUT.test(bank)) throw new Error('Refusing a held-out path.');
  const entries = (await readManifest(bank)).slice(0, limit);
  const signal = new AbortController().signal;
  const sizes: RequestSize[] = [];
  let unrebuildable = 0;
  for (const entry of entries) {
    const rebuilt = await rebuildFirstTurn(bank, entry.captureId, signal);
    if (!rebuilt.ok) { unrebuildable += 1; continue; }
    const request = variant({ ...rebuilt.turn.request, routingPolicyId: 'size-probe', maxModelCostMicros: 0 } as GeneralImageModelRequest);
    sizes.push(measureProjectedRequest(request));
  }
  return { summary: summarizeSizes(sizes, unrebuildable), sizes };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { bank: { type: 'string' }, limit: { type: 'string' }, json: { type: 'boolean' } } });
  if (!values.bank) throw new Error('--bank is required.');
  const { summary } = await measureBank(values.bank, values.limit ? Number(values.limit) : undefined);
  console.log(JSON.stringify(summary, null, values.json ? undefined : 2));
}

if (isEntryModule(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
