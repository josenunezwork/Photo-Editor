export async function boundedOpenAIJson(response: Response, maximumBytes = 512 * 1024): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Provider response was unavailable.');
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maximumBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error('Provider response exceeded the configured size limit.');
      }
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}
