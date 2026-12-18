// React Refresh's runtime ships no types. Tests use it to reload a component as the dev server does (every effect
// cleaned up and set up again, state kept); nothing in the app imports it.
declare module 'react-refresh/runtime' {
  export function injectIntoGlobalHook(globalObject: typeof globalThis): void;
  export function register(type: unknown, id: string): void;
  export function performReactRefresh(): unknown;
}
