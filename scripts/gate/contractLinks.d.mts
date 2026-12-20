export type ContractLinkScope = 'fast' | 'gate';

export interface CompiledContractLink {
  test: string;
  reason: string;
  include: RegExp[];
  includePatterns: string[];
  exclude: RegExp[];
  excludePatterns: string[];
  scopes: ContractLinkScope[];
}

export interface NonScannerTreeTest {
  test: string;
  reason: string;
}

export const TREE_WALK_SOURCE_PATTERN: RegExp;
export const CONTRACT_LINKS: CompiledContractLink[];
export const NON_SCANNER_TREE_TESTS: NonScannerTreeTest[];

export function isTreeWalkingTestSource(source: string): boolean;
export function loadContractLinks(dataPath?: string): {
  links: CompiledContractLink[];
  nonScanners: NonScannerTreeTest[];
};
export function matchingContractTests(
  changed: readonly string[],
  options?: { scope?: ContractLinkScope | 'all'; links?: CompiledContractLink[] },
): string[];
export function trackedTestFiles(root?: string): string[];
export function findUnregisteredTreeWalkingTests(options?: {
  root?: string;
  testFiles?: readonly string[];
  links?: CompiledContractLink[];
  nonScanners?: NonScannerTreeTest[];
}): string[];
