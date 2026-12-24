import type { OpenFailureReason } from './openImportCopy';

/** File admission can supply its own recovery text before decoding begins; every surface shows `message` as is. */
export class FileOpenRefusal extends Error {
  /** `reason` is what a batch notice says beside the file's name; without one it reads as damaged. */
  constructor(message: string, readonly reason?: OpenFailureReason) {
    super(message);
  }
}
