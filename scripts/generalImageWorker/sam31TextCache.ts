import { parseSam31Response, type Sam31TextRequest, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 64;
const keyOf = ({ source, text }: Sam31TextRequest) =>
  JSON.stringify([source.sha256, source.width, source.height, text]);

/** Raw masks let grounding and delivery apply their own admission rules to the same detection. */
export class Sam31TextCache {
  private readonly entries = new Map<string, { value: Sam31Response; bytes: number }>();
  private bytes = 0;

  get(request: Sam31TextRequest): Sam31Response | undefined {
    const key = keyOf(request);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { ...entry.value, requestId: request.requestId };
  }

  set(request: Sam31TextRequest, response: Sam31Response): void {
    const value = parseSam31Response(response);
    if (!value || value.mode !== 'text' || value.requestId !== request.requestId ||
      value.sourceSha256 !== request.source.sha256 || value.width !== request.source.width || value.height !== request.source.height) return;
    const bytes = 2 * (value.masks.reduce((n, m) => n + m.alpha8Base64.length, 0) + (value.acceptedUnion?.alpha8Base64.length ?? 0));
    if (bytes > MAX_BYTES) return;
    const key = keyOf(request);
    this.bytes -= this.entries.get(key)?.bytes ?? 0;
    this.entries.delete(key);
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    while (this.bytes > MAX_BYTES || this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
    }
  }
}
