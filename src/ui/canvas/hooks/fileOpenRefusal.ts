import type { DocumentByteAdmissionRefusal } from '@/lib/document/documentByteAdmission';
import type { MemoryLimitNotice } from '@/state/memoryLimitNotice';

import type { OpenFailureReason } from './openImportCopy';

/** File admission can supply its own recovery text before decoding begins; every surface shows `message` as is. */
export class FileOpenRefusal extends Error {
  /** `reason` is what a batch notice says beside the file's name; without one it reads as damaged. */
  constructor(message: string, readonly reason?: OpenFailureReason) {
    super(message);
  }
}

/** An edit was open on the photo when the file came: a crop frame, a half-drawn lasso, a slider still held. */
export class OpenEditRefusal extends FileOpenRefusal {}

/** The photo has no room for the picture. Shown with `showMemoryLimit`, which offers to make it. */
export class MemoryLimitRefusal extends FileOpenRefusal {
  constructor(readonly refusal: DocumentByteAdmissionRefusal | MemoryLimitNotice) {
    super(refusal.message);
  }
}
