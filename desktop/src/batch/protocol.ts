// What the app's main process (batch/host.ts) and a batch process (batchChild/) say to each other. A batch process is an
// Electron utility process: it can start no other one and open no window, so it asks the main process for both.

/** The bundled programs a batch process may be: the release, and the workers it starts. Nothing else is ever started. */
export const BATCH_PROGRAMS = ['releaseCli', 'batchPhotoWorker', 'releaseQualifyWorker', 'methodWorker', 'releasePersonCheck', 'sharedObjectModel', 'roleProgramCatalogue'] as const;
export type BatchProgram = (typeof BATCH_PROGRAMS)[number];
export const isBatchProgram = (value: unknown): value is BatchProgram => (BATCH_PROGRAMS as readonly unknown[]).includes(value);

/** The first message to a new process. A worker's comes with the port to the process that asked for it. */
export interface BatchStart { readonly op: 'start'; readonly program: BatchProgram; readonly args: readonly string[] }

/** What a process asks of the main process; `id` is its own number for the worker or page. */
export type BatchAsk =
  | { readonly op: 'fork'; readonly id: number; readonly program: BatchProgram; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> }
  | { readonly op: 'kill'; readonly id: number; readonly signal: string }
  | { readonly op: 'page-open'; readonly id: number; readonly call: number; readonly proxy: { readonly server: string; readonly bypass: string } }
  | { readonly op: 'page-goto'; readonly id: number; readonly call: number; readonly url: string }
  | { readonly op: 'page-run'; readonly id: number; readonly call: number; readonly script: string }
  | { readonly op: 'page-close'; readonly id: number; readonly call: number }
  /** The release is over and this is the exit code it chose. */
  | { readonly op: 'finished'; readonly exitCode: number };

export type BatchTell =
  | BatchStart
  /** Comes with the port to the new worker. */
  | { readonly op: 'forked'; readonly id: number }
  | { readonly op: 'worker-stderr'; readonly id: number; readonly bytes: Uint8Array }
  | { readonly op: 'worker-exit'; readonly id: number; readonly code: number }
  | { readonly op: 'answer'; readonly call: number; readonly value?: unknown; readonly error?: string };

/** An Electron `MessagePortMain`, as both sides use it. */
export interface BatchPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { readonly data: unknown }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  start(): void;
  close(): void;
}
