export interface PinnedFile { readonly name: string; readonly bytes: number; readonly sha256: string; readonly url: string }
export interface PinnedList { readonly files: readonly [python: PinnedFile, ...wheels: PinnedFile[]]; readonly leaveOut: readonly string[] }
export declare const DESK: string;
export declare const PACKAGES: string;
export declare function pinned(): PinnedList;
export declare function deskPythonPlace(): string;
export declare function checkPinned(bytes: Buffer, file: Pick<PinnedFile, 'name' | 'bytes' | 'sha256'>): void;
export declare function run(command: string, args: readonly string[], options?: object): void;
export declare function compileAll(python: string, folder: string): void;
export declare function layPython(folder: string, list?: PinnedList, say?: (line: string) => void): Promise<void>;
export declare function makeDeskPython(say?: (line: string) => void): Promise<string>;
