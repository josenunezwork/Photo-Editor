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
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts': '01e05cb7232367d32fb7d0c7dff6c5816649d4a9151ba7c5b5ebfd26e1a00bac',
  'src/lib/automation/generalImage/capability/capabilityStd.ts': 'b2cba28b18e7a1a829da196932e4207a04a857368223d4fffc98a1b3ad64b95d',
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts': '1319dfe6135597f39b2d223b1258a5c286e4b2ac50bca75d395f210764ad4e4b',
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts': '25e0e6abc6b38b39ffd270f003c69c85514485617cf5daafd1431add6707a0b4',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts': 'dca6cbedc689ec77f3ca1457981070b518b4ed359f852a0f457c5bd93e045f95',
  'scripts/catalogue/capabilityNodeSandbox.ts': 'f78cfd2c4ebbfee5b4306e142627ff7a80ee72a58c03cb4dddf69212709dbaec',
});
