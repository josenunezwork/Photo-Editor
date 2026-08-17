/**
 * Convert an optional UI import rejection into data owned by its caller. This
 * deliberately never rethrows: first-use chunks may be absent on a cold
 * offline launch, but that must not bubble to the editor error boundary.
 */
export async function loadOptionalSurface<T>(loader: () => Promise<T>): Promise<
  { readonly status: 'ready'; readonly module: T } | { readonly status: 'unavailable' }
> {
  try {
    return { status: 'ready', module: await loader() };
  } catch {
    return { status: 'unavailable' };
  }
}
