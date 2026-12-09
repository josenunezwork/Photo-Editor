import { gunzipSync, gzipSync } from 'node:zlib';
import { parseSam31Response, type Sam31TextRequest, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 64;
// Masks are 0/255 bytes, so a gzip'd copy is a few KB. Budgeting the raw base64 (about 4 MB per mask with its union)
// held only three names of the w15-mug set (7 names, 9 masks at 1536x1024): each sequential replay evicted the entry it needed next.
type Packed = { value: Sam31Response; masks: readonly Buffer[]; union: Buffer | undefined };
const pack = (text: string) => gzipSync(Buffer.from(text, 'utf8'), { level: 1 });
const unpack = (bytes: Buffer) => gunzipSync(bytes).toString('utf8');
const keyOf = ({ source, text }: Sam31TextRequest) =>
  JSON.stringify([source.sha256, source.width, source.height, text]);

/** Raw masks let grounding and delivery apply their own admission rules to the same detection. */
export class Sam31TextCache {
  private readonly entries = new Map<string, { packed: Packed; bytes: number }>();
  private bytes = 0;

  get(request: Sam31TextRequest): Sam31Response | undefined {
    const key = keyOf(request);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    const { value, masks, union } = entry.packed;
    if (value.mode !== 'text') return undefined;
    return {
      ...value,
      requestId: request.requestId,
      masks: value.masks.map((mask, index) => ({ ...mask, alpha8Base64: unpack(masks[index]!) })),
      ...(value.acceptedUnion && union ? { acceptedUnion: { ...value.acceptedUnion, alpha8Base64: unpack(union) } } : {}),
    };
  }

  set(request: Sam31TextRequest, response: Sam31Response): void {
    const value = parseSam31Response(response);
    if (!value || value.mode !== 'text' || value.requestId !== request.requestId ||
      value.sourceSha256 !== request.source.sha256 || value.width !== request.source.width || value.height !== request.source.height) return;
    const masks = value.masks.map(mask => pack(mask.alpha8Base64));
    const union = value.acceptedUnion ? pack(value.acceptedUnion.alpha8Base64) : undefined;
    const bytes = masks.reduce((n, m) => n + m.length, 0) + (union?.length ?? 0);
    if (bytes > MAX_BYTES) return;
    // The stored value keeps only metadata; the pixel strings live packed beside it.
    const lean = {
      ...value,
      masks: value.masks.map(mask => ({ ...mask, alpha8Base64: '' })),
      ...(value.acceptedUnion ? { acceptedUnion: { ...value.acceptedUnion, alpha8Base64: '' } } : {}),
    } as Sam31Response;
    const key = keyOf(request);
    this.bytes -= this.entries.get(key)?.bytes ?? 0;
    this.entries.delete(key);
    this.entries.set(key, { packed: { value: lean, masks, union }, bytes });
    this.bytes += bytes;
    while (this.bytes > MAX_BYTES || this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
    }
  }
}
