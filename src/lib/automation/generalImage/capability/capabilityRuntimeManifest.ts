/**
 * Generated source-content digest manifest for the `project-capability-v1` runtime.
 *
 * Each entry holds the domain-separated SHA-256 (`capability-runtime-file-v1`) over the exact
 * file bytes on disk for the compiler, standard library, worker source, protocol, browser sandbox,
 * and Node child-process sandbox. Keeping these digests in a plain TypeScript module avoids `?raw`
 * bundler dependencies and Node `fs` imports in browser bundles while ensuring any one-byte source
 * change anywhere in the runtime invalidates previously authored proofs.
 *
 * Fail direction: `capabilityProof.test.ts` recomputes every file digest directly from disk and
 * fails on any drift between the source files and this manifest.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityProof.ts` hashes this manifest
 * into `CAPABILITY_RUNTIME_DIGEST`.
 */
export const CAPABILITY_RUNTIME_FILE_DIGEST_DOMAIN = 'capability-runtime-file-v1' as const;

export const CAPABILITY_RUNTIME_SOURCE_FILES = Object.freeze([
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts',
  'src/lib/automation/generalImage/capability/capabilityStd.ts',
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts',
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts',
  'scripts/catalogue/capabilityNodeSandbox.ts',
] as const);

export type CapabilityRuntimeSourceFile = (typeof CAPABILITY_RUNTIME_SOURCE_FILES)[number];

export const CAPABILITY_RUNTIME_FILE_DIGESTS: Readonly<Record<CapabilityRuntimeSourceFile, string>> = Object.freeze({
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts': '280f2bce572526ac3c67c57f846492c0c3ad5f5d281565c56aa10efd1bcd2704',
  'src/lib/automation/generalImage/capability/capabilityStd.ts': '48ef564e73dd2106636cf9381cd05161e65fc899aea45dda9219697feba69e37',
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts': '2dac76d60211acfafb20f91af3a95b26fcf4a0e7c3fefe50624a2d4113c5d4d5',
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts': 'a7709399ebb3838a6d7d7a764d31ab4e71f3d56b17ec338a17f9845d4f26e816',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts': '9a0a7fb2af62c1360d90fa9c2e44ff86a6d971c76dbfe2b0ad7e4e75ee524179',
  'scripts/catalogue/capabilityNodeSandbox.ts': '93e92d2e11fe9767c682e7f16d177521d02bae2917b3b80e72f07cdb629f043f',
});
