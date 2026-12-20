import { isModulePreloadError } from './errorLog';
import { createElement, lazy, type Attributes, type ComponentProps, type ComponentType } from 'react';

/** A new lazy identity discards React's rejected promise without rewriting module URLs. */
export function retryableLazy<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  let Resolved: ComponentType<Props> | null = null;
  let inFlight: Promise<{ default: ComponentType<Props> }> | null = null;
  let generation = 0;
  const loadOnce = (): Promise<{ default: ComponentType<Props> }> => {
    if (inFlight) return inFlight;
    const token = generation;
    const pending = (async () => {
      const module = await load().catch(async (error: unknown) => { throw await describeModuleFailure(error); });
      if (!module?.default) throw new TypeError('Failed to fetch dynamically imported module: empty preload result');
      if (token === generation) Resolved = module.default;
      return module;
    })();
    inFlight = pending;
    return pending;
  };
  const makeLazy = () => lazy(loadOnce);
  let Current = makeLazy();
  function Retryable(props: Props) {
    if (Resolved) return createElement(Resolved, props as Attributes & Props);
    return createElement(Current, props as Attributes & ComponentProps<typeof Current>);
  }
  Retryable.preload = (): Promise<void> => {
    const token = generation;
    return loadOnce().then(
      () => undefined,
      () => {
        if (token === generation) inFlight = null;
      },
    );
  };
  Retryable.retry = () => {
    generation += 1;
    Resolved = null;
    inFlight = null;
    Current = makeLazy();
  };
  return Retryable;
}

const HASHED_CHUNK_ASSET = /[/-][\w-]+-[\w-]{8,}\.(?:js|mjs|css)\b/;

/** Only an explicit HTTP failure for a hashed chunk asset establishes a stale deployment. */
export function isStaleChunkError(error: Error): boolean {
  return /(?:404|410)\b/.test(error.message) && HASHED_CHUNK_ASSET.test(error.message);
}

export async function checkpointThenReload(checkpoint: () => Promise<boolean>, reload: () => void): Promise<boolean> {
  try {
    if (!await checkpoint()) return false;
    reload();
    return true;
  } catch { return false; }
}

const APP_SHELL_ROOT = /\bid=["']?root\b/;
const APP_SHELL_ASSET = /<(?:script|link)\b[^>]+(?:src|href)=["']?\.\/assets\/[^"'\s>]+/i;

function isHtmlResponse(response: Pick<Response, 'headers'>): boolean {
  const mime = (response.headers?.get?.('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
  return mime === 'text/html';
}

function isAppShellHtml(text: string): boolean {
  return APP_SHELL_ROOT.test(text) && APP_SHELL_ASSET.test(text);
}

/** Browsers omit HTTP status from import errors; a same-origin HEAD can identify a removed hashed chunk. */
export async function describeModuleFailure(error: unknown): Promise<unknown> {
  if (!(error instanceof Error) || !isModulePreloadError(error) || typeof location === 'undefined'
    || navigator.onLine === false || isStaleChunkError(error)) return error;
  const asset = error.message.match(/(?:https?:\/\/[^\s]+|\/(?:assets|[\w-]+-lazy)\/[^\s]+)\.(?:js|mjs|css)(?:\?[^\s]*)?/u)?.[0];
  if (!asset || !HASHED_CHUNK_ASSET.test(asset)) return error;
  try {
    const url = new URL(asset, location.href);
    if (url.origin !== location.origin) return error;
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (response.status === 404 || response.status === 410) return new TypeError(`Failed to fetch dynamically imported module: ${response.status} ${url.pathname}`, { cause: error });
    // Static SPA hosts without 404.html answer missing hashed chunks with 200 text/html (index.html).
    if (response.status === 200 && isHtmlResponse(response)) {
      // A query string bypasses the active service worker (public/sw.js skips URLs with search params),
      // so the GET reaches the same host that answered HEAD instead of getting a 503 integrity refusal.
      const probeUrl = new URL(url.href);
      if (!probeUrl.search) probeUrl.search = '?stale-probe=1';
      const bodyResponse = await fetch(probeUrl, { method: 'GET', cache: 'no-store' });
      if (bodyResponse.status === 404 || bodyResponse.status === 410) {
        return new TypeError(`Failed to fetch dynamically imported module: ${bodyResponse.status} ${url.pathname}`, { cause: error });
      }
      if (bodyResponse.status === 200 && isHtmlResponse(bodyResponse) && isAppShellHtml(await bodyResponse.text())) {
        return new TypeError(`Failed to fetch dynamically imported module: 404 ${url.pathname}`, { cause: error });
      }
    }
  } catch { /* Network failures leave the original retryable error intact. */ }
  return error;
}
