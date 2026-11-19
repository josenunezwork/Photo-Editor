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
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts': '5c765b09cf8b28993f4bc96ab4470c1d2829e8650d56b313ce5f47752a6cf52b',
  'src/lib/automation/generalImage/capability/capabilityStd.ts': '4370493ef9ce085e741cadb97a366fa2d4c2c620ec18c7a09c807ee4a46eed34',
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts': '99527a29236737da9e2383ec41734b626d83db295ad5404d4c7a4a93e9905fc4',
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts': 'a971d69a5e44144e2ce5e223ebb281d1a98b14f5f13d1f9e0e10ffe4bc2fcd71',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts': '9a0a7fb2af62c1360d90fa9c2e44ff86a6d971c76dbfe2b0ad7e4e75ee524179',
  'scripts/catalogue/capabilityNodeSandbox.ts': '3d7c3a6769c6716a2bb1908c2d399e979ea1d2c6d500f894882764c140609d7a',
});
