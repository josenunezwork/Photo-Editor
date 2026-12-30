/**
 * How a reply of Google is read for a job in steps. These are the same numbers, words and reader as in `geminiImageService.ts`;
 * they stand here a second time because that file sends with a key, and what the stand-in engine loads may not reach such a
 * file. `chainService.test.ts` holds the two against each other.
 */
export const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
export const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
export const GEMINI_GENERATION_BLOCK_CODES = new Set([
  'safety', 'recitation', 'language', 'prohibited_content', 'spii', 'blocklist',
  'image_safety', 'image_prohibited_content', 'image_recitation', 'image_other', 'content_blocked',
]);

export async function boundedErrorBodyAllowNonOk(response: Response, limit: number, signal?: AbortSignal): Promise<Readonly<{ payload: unknown; rawText: string | null }>> {
  if (!response.body) return { payload: null, rawText: null };
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => undefined); return { payload: null, rawText: null }; }
      parts.push(item.value);
    }
  } catch {
    return { payload: null, rawText: null };
  } finally { reader.releaseLock(); }
  if (signal?.aborted) return { payload: null, rawText: null };
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  const decoded = new TextDecoder().decode(result);
  try { return { payload: JSON.parse(decoded) as unknown, rawText: decoded }; }
  catch { return { payload: null, rawText: decoded }; }
}
