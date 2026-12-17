/** What a HEIC open does when the decoder itself cannot be downloaded, as on a first open offline. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDecodeFailureMessage, openDecodeReason } from '@/ui/canvas/hooks/openImportCopy';

const heic = () => new Uint8Array(readFileSync('tests/fixtures/formats/heic.heic'));

describe('the HEIC decoder download', () => {
  const wasm = new Uint8Array(readFileSync('node_modules/libheif-js/libheif-wasm/libheif.wasm'));
  const answer = (body: BodyInit, status = 200) => () => Promise.resolve(new Response(body, { status }));

  /** The loader as a page runs it: an http address, a stubbed network and one Cache Storage holding a kept copy. */
  async function load(...answers: (() => Promise<Response>)[]) {
    const fetchStub = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
    for (const next of answers) fetchStub.mockImplementationOnce(next);
    const forgotten: string[] = [];
    vi.stubGlobal('fetch', fetchStub);
    vi.stubGlobal('caches', { keys: async () => ['deploy'], open: async () => ({ delete: async (url: URL) => { forgotten.push(url.href); return true; } }) });
    vi.stubGlobal('URL', class extends URL { constructor(path: string | URL) { super(String(path), 'https://editor.test/a/b/c/'); } });
    vi.resetModules();
    const { default: loadLibheif } = await import('./libheifWasm');
    const outcome = await loadLibheif().then(() => 'ready', (error: unknown) => (error as Error).message);
    return { outcome, forgotten, modes: fetchStub.mock.calls.map(([, init]) => init?.cache) };
  }

  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('knows the exact size of the installed binary', async () => {
    expect((await import('./libheifWasm')).LIBHEIF_WASM_BYTES).toBe(wasm.length);
  });

  it('accepts the whole binary at once', async () => {
    expect(await load(answer(wasm))).toEqual({ outcome: 'ready', forgotten: [], modes: ['default'] });
  });

  it('fails on an answer that is not OK, without asking again', async () => {
    expect(await load(answer('Offline', 503))).toEqual({ outcome: 'libheif.wasm: HTTP 503', forgotten: [], modes: ['default'] });
  });

  it.each([
    ['a sign-in page answered as 200', '<!doctype html><p>Sign in</p>', 29],
    ['a binary cut short', wasm.slice(0, 900_000), 900_000],
  ])('fails on %s and keeps no copy of it', async (_name, body, size) => {
    const { outcome, forgotten, modes } = await load(answer(body), answer(body));
    expect(outcome).toBe(`libheif.wasm: ${String(size)} bytes, expected 1463506`);
    expect(forgotten).toHaveLength(2);
    expect(forgotten[0]).toMatch(/^https:\/\/editor\.test\/.*libheif\.wasm$/);
    expect(modes).toEqual(['default', 'reload']);
  });

  it('replaces a bad kept copy in the same open when the network has the whole binary', async () => {
    expect(await load(answer(wasm.slice(0, 900_000)), answer(wasm))).toMatchObject({ outcome: 'ready', modes: ['default', 'reload'] });
  });
});

describe('a HEIC decoder that cannot be downloaded', () => {
  afterEach(() => {
    vi.doUnmock('./libheifWasm');
    vi.resetModules();
  });

  it('says a one-time download is needed, never that the photo is damaged, and works on the next try', async () => {
    const real = await vi.importActual<typeof import('./libheifWasm')>('./libheifWasm');
    let online = false;
    vi.resetModules();
    vi.doMock('./libheifWasm', () => ({ default: () => online ? real.default() : Promise.reject(new Error('libheif.wasm: HTTP 503')) }));
    const { decodeHeic, ForeignImageDecodeError } = await import('./foreignImageDecode');

    const failure: unknown = await decodeHeic(heic()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'HeicDecoderUnavailableError', cause: { message: 'libheif.wasm: HTTP 503' } });
    expect(failure).not.toBeInstanceOf(ForeignImageDecodeError);
    const reason = openDecodeReason(failure, 'IMG_1.heic');
    expect(reason).toBe('heic-download');
    expect(openDecodeFailureMessage(reason!, 'IMG_1.heic')).toContain('Check your internet connection');

    online = true;
    expect(await decodeHeic(heic())).toMatchObject({ width: 64, height: 48 });
  });

  it('does not blame the connection when the decoder arrives but will not start', async () => {
    vi.resetModules();
    vi.doMock('./libheifWasm', () => ({ default: () => Promise.resolve(() => { throw new WebAssembly.CompileError('unsupported'); }) }));
    const { decodeHeic } = await import('./foreignImageDecode');
    const failure: unknown = await decodeHeic(heic()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(WebAssembly.CompileError);
    expect(openDecodeReason(failure, 'IMG_1.heic')).toBeNull();
  });
});
