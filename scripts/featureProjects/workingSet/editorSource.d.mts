/** `blob` is git's own id of the bytes. */
export interface CommittedFile { path: string; blob: string; bytes: number }
export function isSourceFile(path: string): boolean;
export function readCommittedEditorSource(root: string): { revision: string; files: CommittedFile[]; missing: string[] };
export function isCommittedSource(file: CommittedFile, bytes: Uint8Array): boolean;
