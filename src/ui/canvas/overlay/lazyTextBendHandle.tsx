import { lazy, Suspense, type ComponentProps } from 'react';

const TextBendHandle = lazy(async () => ({ default: (await import('./TextBendHandle')).TextBendHandle }));

/** The bend handle, loaded the first time a text is selected under the Text tool: the options bar imports only this. */
export function LazyTextBendHandle(props: ComponentProps<typeof TextBendHandle>) {
  return <Suspense fallback={null}><TextBendHandle {...props} /></Suspense>;
}
