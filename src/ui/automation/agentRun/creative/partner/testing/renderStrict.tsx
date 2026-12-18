import { StrictMode, type ReactElement, type ReactNode } from 'react';
import { render, renderHook, type RenderHookOptions, type RenderOptions } from '@testing-library/react';

/**
 * Mounts `ui` under React's StrictMode, as `src/main.tsx` mounts the app. Use it for any component or hook whose
 * effects start or cancel async work: StrictMode's rehearsal runs each cleanup and set-up once more, and a set that
 * only survives a bare `render` has broken in the browser before.
 */
export function renderStrict(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return render(ui, { ...options, wrapper: StrictWrapper });
}

/** `renderHook` under StrictMode; see `renderStrict`. */
export function renderHookStrict<Result, Props>(callback: (props: Props) => Result, options?: Omit<RenderHookOptions<Props>, 'wrapper'>) {
  return renderHook(callback, { ...options, wrapper: StrictWrapper });
}

function StrictWrapper({ children }: { readonly children?: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}
