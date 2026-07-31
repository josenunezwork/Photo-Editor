import { describe, expect, it } from 'vitest';

import { BoundedJsonResponseError, readBoundedJsonResponseText } from './boundedJsonResponse';

function streamed(chunks: readonly Uint8Array[], onCancel?: () => void): Response {
  let index = 0;
  return new Response(new ReadableStream<Uint8Array>({
    cancel: onCancel,
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  }));
}

describe('bounded JSON response reader', () => {
  it('rejects a declared oversize body before opening the stream', async () => {
    let opened = 0;
    const response = {
      get body() { opened += 1; throw new Error('The stream must not be opened.'); },
      headers: new Headers({ 'content-length': '11' }),
      text: async () => { throw new Error('The fallback must not run.'); },
    } as unknown as Response;
    await expect(readBoundedJsonResponseText(response, { maxBytes: 10 })).rejects.toMatchObject({ code: 'body-too-large' });
    expect(opened).toBe(0);
  });

  it('cancels a chunked response as soon as its byte budget is crossed', async () => {
    let cancelled = 0;
    const response = streamed([new TextEncoder().encode('{"a":'), new TextEncoder().encode('12345}')], () => { cancelled += 1; });
    await expect(readBoundedJsonResponseText(response, { maxBytes: 8 })).rejects.toBeInstanceOf(BoundedJsonResponseError);
    expect(cancelled).toBe(1);
  });

  it('keeps an external abort active while a streamed body stalls', async () => {
    let cancelled = 0;
    const response = new Response(new ReadableStream<Uint8Array>({
      cancel() { cancelled += 1; },
      pull() { return new Promise<void>(() => undefined); },
    }));
    const controller = new AbortController();
    const pending = readBoundedJsonResponseText(response, { maxBytes: 10, signal: controller.signal });
    controller.abort(new DOMException('stop', 'AbortError'));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(1);
  });

  it('accepts an exactly capped body and leaves malformed JSON for the parser boundary', async () => {
    const source = '{"x":1}';
    await expect(readBoundedJsonResponseText(streamed([new TextEncoder().encode(source)]), { maxBytes: source.length })).resolves.toBe(source);
    await expect(readBoundedJsonResponseText(streamed([new TextEncoder().encode('{')]), { maxBytes: 1 })).resolves.toBe('{');
  });
});
