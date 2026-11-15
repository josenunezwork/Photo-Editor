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

/** Only an explicit HTTP failure for a hashed script establishes a stale deployment. */
export function isStaleChunkError(error: Error): boolean {
  return /(?:404|410)\b/.test(error.message) && /[/-][\w-]+-[\w-]{8,}\.js\b/.test(error.message);
}

export async function checkpointThenReload(checkpoint: () => Promise<boolean>, reload: () => void): Promise<boolean> {
  try {
    if (!await checkpoint()) return false;
    reload();
    return true;
  } catch { return false; }
}

/** Browsers omit HTTP status from import errors; a same-origin HEAD can identify a removed hashed chunk. */
export async function describeModuleFailure(error: unknown): Promise<unknown> {
  if (!(error instanceof Error) || !isModulePreloadError(error) || typeof location === 'undefined'
    || navigator.onLine === false || isStaleChunkError(error)) return error;
  const script = error.message.match(/(?:https?:\/\/[^\s]+|\/(?:assets|[\w-]+-lazy)\/[^\s]+)\.js(?:\?[^\s]*)?/u)?.[0];
  if (!script || !/[/-][\w-]+-[\w-]{8,}\.js\b/.test(script)) return error;
  try {
    const url = new URL(script, location.href);
    if (url.origin !== location.origin) return error;
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (response.status === 404 || response.status === 410) return new TypeError(`Failed to fetch dynamically imported module: ${response.status} ${url.pathname}`, { cause: error });
  } catch { /* Network failures leave the original retryable error intact. */ }
  return error;
}
