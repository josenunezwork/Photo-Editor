declare global {
  interface Window { __handStandIn?: typeof fetch }
}

/** A development page may answer in place of the service: same request, same counting, same reader, no network, no key. */
export const handStandIn = (): typeof fetch | undefined => (import.meta.env.DEV && typeof window !== 'undefined' ? window.__handStandIn : undefined);
