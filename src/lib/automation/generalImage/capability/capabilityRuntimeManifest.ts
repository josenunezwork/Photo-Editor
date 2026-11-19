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
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts': '0321e5c6cc8cdb59b9be08ee0024c2b6e09a5be49fee55e4ad3b7974a0a5e806',
  'src/lib/automation/generalImage/capability/capabilityStd.ts': 'e8121bb4071f7354e9afe9164f96e0ca72937b23ee408f0fc654411382fc8df6',
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts': '99527a29236737da9e2383ec41734b626d83db295ad5404d4c7a4a93e9905fc4',
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts': '4cdaf3953a13334ade73d6ca94b6c8939b6d15314cfc505180ed0f91e554181e',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts': '9a0a7fb2af62c1360d90fa9c2e44ff86a6d971c76dbfe2b0ad7e4e75ee524179',
  'scripts/catalogue/capabilityNodeSandbox.ts': '3d7c3a6769c6716a2bb1908c2d399e979ea1d2c6d500f894882764c140609d7a',
});
