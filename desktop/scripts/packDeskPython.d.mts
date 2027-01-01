import type { PinnedList } from './deskPython.mjs';

export declare function isDeskCode(path: string): boolean;
export declare function layPacker(folder: string): void;
export declare function signArgs(identity: string, exceptions: string): { readonly library: readonly string[]; readonly program: readonly string[] };
export declare function signingIdentity(mac: { readonly hardenedRuntime?: boolean; readonly identity?: string }): string;
export declare function layForApp(tree: string, list?: PinnedList, say?: (line: string) => void): Promise<void>;
export declare function writtenLicences(tree: string): string;
