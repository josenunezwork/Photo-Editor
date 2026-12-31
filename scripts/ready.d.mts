export interface Finished { status: number; output: string }
export interface Findings { stops: string[]; fixed: string[]; notes: string[] }
export function mergeState(root: string, base: string, fix: boolean): Findings;
export function changedText(root: string, changed: readonly string[]): Promise<Findings>;
export function folderListingTests(root: string): Findings;
export function runnerPackages(root: string): Findings;
export function savedLookDeclaration(root: string, check: Finished, fix: boolean): Findings;
export function staticCheck(name: string, check: Finished): Findings;
export function longTests(base: string, listing: Finished): Findings;
export function checkReady(options: {
  root: string;
  base?: string;
  fix?: boolean;
  run?: (command: string, args: string[]) => Promise<Finished>;
}): Promise<Findings>;
