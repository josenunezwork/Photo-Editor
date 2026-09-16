// Declarations for the capacity harness, so `scripts/concurrent-capacity-env.test.ts`
// can typecheck its import of the plain-JavaScript runner (allowJs is off).
export declare const CAPACITY_SUCCESS_MESSAGE: string;

export declare function resolveCapacityEnv(env?: Record<string, string | undefined>): {
  url: string;
  anonKey: string;
  serviceKey: string;
};
