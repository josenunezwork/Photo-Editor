import { createElement, lazy, type Attributes, type ComponentProps, type ComponentType } from 'react';

/** A new lazy identity discards React's rejected promise without rewriting module URLs. */
export function retryableLazy<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  const makeLazy = () => lazy(async () => {
    const module = await load();
    if (!module?.default) throw new TypeError('Failed to fetch dynamically imported module: empty preload result');
    return module;
  });
  let Current = makeLazy();
  function Retryable(props: Props) { return createElement(Current, props as Attributes & ComponentProps<typeof Current>); }
  Retryable.retry = () => { Current = makeLazy(); };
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
